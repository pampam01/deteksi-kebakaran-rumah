export const EVALUATION_METHODS = Object.freeze([
  'mq2',
  'temperature',
  'flame',
  'or',
  'fusion'
]);

export const METHOD_LABELS = Object.freeze({
  mq2: 'MQ-2 Tunggal',
  temperature: 'Suhu DHT22',
  flame: 'Flame Sensor',
  or: 'Logika OR',
  fusion: 'Multi-Sensor Fusion'
});

function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

export function normalizeSamplesList(samplesMapOrArray) {
  if (!samplesMapOrArray) return [];
  const raw = Array.isArray(samplesMapOrArray)
    ? samplesMapOrArray
    : Object.values(samplesMapOrArray);

  return raw
    .filter((s) => s && typeof s === 'object' && typeof s.timestamp === 'number')
    .sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return (a.sequence || 0) - (b.sequence || 0);
    });
}

export function verifyDatasetCompleteness(metadata, samplesMapOrArray) {
  const samples = normalizeSamplesList(samplesMapOrArray);
  let sequenceGaps = 0;
  for (let i = 1; i < samples.length; i += 1) {
    const prevSeq = Number(samples[i - 1].sequence);
    const currSeq = Number(samples[i].sequence);
    if (Number.isFinite(prevSeq) && Number.isFinite(currSeq) && currSeq - prevSeq > 1) {
      sequenceGaps += currSeq - prevSeq - 1;
    }
  }
  const reportedLost = Number(metadata?.lostSamples || 0);
  const complete = samples.length > 0 && sequenceGaps === 0 && reportedLost === 0 && metadata?.status !== 'INCOMPLETE';

  return {
    sampleCount: samples.length,
    sequenceGaps,
    reportedLost,
    complete
  };
}

export function evaluateExperimentSamples(metadata, samplesMapOrArray) {
  const samples = normalizeSamplesList(samplesMapOrArray);
  const evalStart = Number(metadata?.referenceStartTime || metadata?.startedAt || 0);
  const groundTruthFire = Boolean(metadata?.groundTruthFire);

  const statusCounts = { NORMAL: 0, CHECKING: 0, ALARM: 0 };
  for (const sample of samples) {
    if (sample.status === 'NORMAL' || sample.status === 'CHECKING' || sample.status === 'ALARM') {
      statusCounts[sample.status] += 1;
    }
  }

  const methods = {};
  for (const method of EVALUATION_METHODS) {
    let firstAlarmTime = null;
    for (const sample of samples) {
      if (sample.timestamp < evalStart) continue;
      if (sample.decisions && sample.decisions[method] === true) {
        firstAlarmTime = sample.timestamp;
        break;
      }
    }

    const predictedFire = firstAlarmTime !== null;
    const responseTimeMs =
      groundTruthFire &&
      predictedFire &&
      typeof metadata?.referenceStartTime === 'number' &&
      metadata.referenceStartTime > 0 &&
      firstAlarmTime >= metadata.referenceStartTime
        ? firstAlarmTime - metadata.referenceStartTime
        : null;

    methods[method] = {
      predictedFire,
      firstAlarmTime,
      responseTimeMs
    };
  }

  const completeness = verifyDatasetCompleteness(metadata, samples);

  return {
    experimentId: metadata?.experimentId || '',
    groundTruthFire,
    sampleCount: samples.length,
    statusCounts,
    completeness,
    methods
  };
}

export function computeResearchMetrics(experimentsCollection) {
  const entries = Array.isArray(experimentsCollection)
    ? experimentsCollection
    : Object.values(experimentsCollection || {});

  const eligible = [];
  let incompleteCount = 0;
  let runningCount = 0;

  for (const exp of entries) {
    if (!exp || !exp.metadata) continue;
    const status = exp.metadata.status;
    if (status === 'RUNNING') {
      runningCount += 1;
      continue;
    }
    if (status === 'INCOMPLETE') {
      incompleteCount += 1;
      continue;
    }
    if (status === 'COMPLETED' || status === 'ARCHIVED') {
      const evaluated = exp.results && exp.results.methods
        ? exp.results
        : evaluateExperimentSamples(exp.metadata, exp.samples);
      eligible.push({ metadata: exp.metadata, evaluated });
    }
  }

  const statusCounts = { NORMAL: 0, CHECKING: 0, ALARM: 0 };
  for (const item of eligible) {
    const sc = item.evaluated.statusCounts || {};
    statusCounts.NORMAL += Number(sc.NORMAL || 0);
    statusCounts.CHECKING += Number(sc.CHECKING || 0);
    statusCounts.ALARM += Number(sc.ALARM || 0);
  }

  const methods = {};
  for (const method of EVALUATION_METHODS) {
    let tp = 0;
    let tn = 0;
    let fp = 0;
    let fn = 0;
    const responseTimes = [];

    for (const item of eligible) {
      const gt = Boolean(item.metadata.groundTruthFire);
      const mRes = item.evaluated.methods?.[method];
      if (!mRes) continue;
      const pred = Boolean(mRes.predictedFire);

      if (gt && pred) tp += 1;
      else if (!gt && !pred) tn += 1;
      else if (!gt && pred) fp += 1;
      else if (gt && !pred) fn += 1;

      if (gt && pred && typeof mRes.responseTimeMs === 'number' && mRes.responseTimeMs >= 0) {
        responseTimes.push(mRes.responseTimeMs);
      }
    }

    const totalTrials = tp + tn + fp + fn;
    const falseAlarmRate = safeDivide(fp, fp + tn);
    const missedDetectionRate = safeDivide(fn, fn + tp);
    const precision = safeDivide(tp, tp + fp);
    const sensitivity = safeDivide(tp, tp + fn);
    const accuracy = safeDivide(tp + tn, totalTrials);
    const f1Score =
      precision !== null && sensitivity !== null && precision + sensitivity > 0
        ? (2 * precision * sensitivity) / (precision + sensitivity)
        : null;
    const avgResponseTimeMs =
      responseTimes.length > 0
        ? responseTimes.reduce((acc, v) => acc + v, 0) / responseTimes.length
        : null;

    methods[method] = {
      label: METHOD_LABELS[method],
      totalTrials,
      tp,
      tn,
      fp,
      fn,
      falseAlarmRate,
      missedDetectionRate,
      precision,
      sensitivity,
      accuracy,
      f1Score,
      avgResponseTimeMs,
      detectedFireTrials: responseTimes.length
    };
  }

  return {
    evaluatedTrials: eligible.length,
    incompleteCount,
    runningCount,
    statusCounts,
    methods
  };
}
