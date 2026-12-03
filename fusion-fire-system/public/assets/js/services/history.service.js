import {
  endAt,
  get,
  limitToFirst,
  limitToLast,
  orderByChild,
  query,
  ref,
  startAt
} from '../../vendor/firebase-sdk.js';
import { getFirebaseClients } from '../config/firebase.js';
import { enumerateWibDateKeys, getWibDateKey, wibDateBoundaryToEpoch } from '../utils/date.js';

function matchesStatusFilter(record, statusFilter) {
  if (!statusFilter || statusFilter === 'ALL') return true;
  if (statusFilter === 'FAULT') {
    const sv = record.sensorValid || {};
    return sv.mq2 === false || sv.dht22 === false || sv.flame === false;
  }
  return record.status === statusFilter;
}

async function queryPartitionPage({ db, basePath, minTs, maxTs, sortOrder, pageSize, cursor }) {
  const targetRef = ref(db, basePath);
  const fetchLimit = pageSize + 40; // small buffer in case status filter skips rows

  let q;
  if (sortOrder === 'asc') {
    const startVal = cursor ? cursor.timestamp : minTs;
    q = cursor
      ? query(targetRef, orderByChild('timestamp'), startAt(startVal, cursor.id), endAt(maxTs), limitToFirst(fetchLimit))
      : query(targetRef, orderByChild('timestamp'), startAt(startVal), endAt(maxTs), limitToFirst(fetchLimit));
  } else {
    const endVal = cursor ? cursor.timestamp : maxTs;
    q = cursor
      ? query(targetRef, orderByChild('timestamp'), startAt(minTs), endAt(endVal, cursor.id), limitToLast(fetchLimit))
      : query(targetRef, orderByChild('timestamp'), startAt(minTs), endAt(endVal), limitToLast(fetchLimit));
  }

  const snap = await get(q);
  if (!snap.exists()) return [];

  const entries = [];
  snap.forEach((child) => {
    const val = child.val();
    if (val && typeof val.timestamp === 'number') {
      entries.push({ ...val, id: child.key });
    }
  });

  entries.sort((a, b) => {
    if (a.timestamp !== b.timestamp) {
      return sortOrder === 'asc' ? a.timestamp - b.timestamp : b.timestamp - a.timestamp;
    }
    return sortOrder === 'asc'
      ? String(a.id).localeCompare(String(b.id))
      : String(b.id).localeCompare(String(a.id));
  });

  return entries;
}

export async function fetchHistoryPage({
  mode = 'operational', // 'operational' | 'experiment'
  deviceId = 'esp32-001',
  experimentId = '',
  startDate = getWibDateKey(),
  endDate = getWibDateKey(),
  status = 'ALL',
  sortOrder = 'desc',
  pageSize = 25,
  cursor = null
}) {
  const { db } = await getFirebaseClients();
  const minTs = wibDateBoundaryToEpoch(startDate, false) ?? 0;
  const maxTs = wibDateBoundaryToEpoch(endDate, true) ?? Date.now();

  if (mode === 'experiment') {
    if (!experimentId) {
      return { rows: [], hasMore: false, nextCursor: null };
    }
    const collected = [];
    let localCursor = cursor ? { timestamp: cursor.timestamp, id: cursor.id } : null;
    let exhausted = false;

    while (collected.length < pageSize + 1 && !exhausted) {
      const batch = await queryPartitionPage({
        db,
        basePath: `experiments/${experimentId}/samples`,
        minTs,
        maxTs,
        sortOrder,
        pageSize,
        cursor: localCursor
      });

      const filteredBatch = batch.filter((row) => !(localCursor && row.id === localCursor.id));
      if (filteredBatch.length === 0) {
        exhausted = true;
        break;
      }

      for (const row of filteredBatch) {
        if (matchesStatusFilter(row, status)) {
          collected.push(row);
          if (collected.length >= pageSize + 1) break;
        }
      }

      const lastRaw = filteredBatch[filteredBatch.length - 1];
      localCursor = { timestamp: lastRaw.timestamp, id: lastRaw.id };
      if (batch.length < pageSize + 40) exhausted = true;
    }

    const hasMore = collected.length > pageSize;
    const rows = collected.slice(0, pageSize);
    const lastRow = rows[rows.length - 1];
    return {
      rows,
      hasMore,
      nextCursor: hasMore && lastRow ? { timestamp: lastRow.timestamp, id: lastRow.id } : null
    };
  }

  // Operational history across WIB date partitions
  const dateKeys = enumerateWibDateKeys(startDate, endDate);
  const orderedDates = sortOrder === 'asc' ? dateKeys : dateKeys.slice().reverse();
  const startIdx = cursor?.dateKey ? Math.max(0, orderedDates.indexOf(cursor.dateKey)) : 0;

  const collected = [];
  let nextCursor = null;

  for (let i = startIdx; i < orderedDates.length && collected.length < pageSize + 1; i += 1) {
    const dk = orderedDates[i];
    let localCursor =
      cursor && cursor.dateKey === dk && i === startIdx
        ? { timestamp: cursor.timestamp, id: cursor.id }
        : null;
    let partExhausted = false;

    while (collected.length < pageSize + 1 && !partExhausted) {
      const batch = await queryPartitionPage({
        db,
        basePath: `devices/${deviceId}/history/${dk}`,
        minTs,
        maxTs,
        sortOrder,
        pageSize,
        cursor: localCursor
      });

      const unvisited = batch.filter((r) => !(localCursor && r.id === localCursor.id));
      if (unvisited.length === 0) {
        partExhausted = true;
        break;
      }

      for (const row of unvisited) {
        if (matchesStatusFilter(row, status)) {
          collected.push({ ...row, dateKey: dk });
          if (collected.length >= pageSize + 1) break;
        }
      }

      const lastRaw = unvisited[unvisited.length - 1];
      localCursor = { timestamp: lastRaw.timestamp, id: lastRaw.id };
      if (batch.length < pageSize + 40) partExhausted = true;
    }
  }

  const hasMore = collected.length > pageSize;
  const rows = collected.slice(0, pageSize);
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow) {
    nextCursor = {
      dateKey: lastRow.dateKey,
      timestamp: lastRow.timestamp,
      id: lastRow.id
    };
  }

  return { rows, hasMore, nextCursor };
}

export async function fetchAllFilteredHistory(params, { maxRecords = 2000 } = {}) {
  const all = [];
  let cursor = null;
  let hasMore = true;
  let truncated = false;

  while (hasMore) {
    const page = await fetchHistoryPage({
      ...params,
      pageSize: 100,
      cursor
    });
    all.push(...page.rows);
    if (all.length >= maxRecords) {
      truncated = page.hasMore;
      break;
    }
    hasMore = page.hasMore;
    cursor = page.nextCursor;
  }

  return {
    rows: all.slice(0, maxRecords),
    truncated
  };
}
