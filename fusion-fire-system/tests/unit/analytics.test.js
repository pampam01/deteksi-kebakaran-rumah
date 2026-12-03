import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeResearchMetrics,
  evaluateExperimentSamples,
  verifyDatasetCompleteness
} from '../../public/assets/js/services/analytics.service.js';

test('Division by zero yields null (N/A) instead of fabricated 100% or 0%', () => {
  const emptyMetrics = computeResearchMetrics([]);
  assert.equal(emptyMetrics.evaluatedTrials, 0);
  assert.equal(emptyMetrics.methods.fusion.falseAlarmRate, null);
  assert.equal(emptyMetrics.methods.fusion.missedDetectionRate, null);
  assert.equal(emptyMetrics.methods.fusion.precision, null);
  assert.equal(emptyMetrics.methods.fusion.accuracy, null);
  assert.equal(emptyMetrics.methods.fusion.f1Score, null);
  assert.equal(emptyMetrics.methods.fusion.avgResponseTimeMs, null);
});

test('Computes confusion matrix, FAR, MDR, F1, and response time per experiment', () => {
  const experiments = [
    // Trial 1: Non-fire (smoke disturbance) -> OR false alarms, Fusion avoids false alarm (TN)
    {
      metadata: {
        experimentId: 'exp-1',
        groundTruthFire: false,
        status: 'COMPLETED',
        startedAt: 1000,
        referenceStartTime: 2000
      },
      samples: {
        s1: {
          timestamp: 2500,
          sequence: 1,
          status: 'CHECKING',
          decisions: { mq2: true, temperature: false, flame: false, or: true, fusion: false }
        },
        s2: {
          timestamp: 3000,
          sequence: 2,
          status: 'NORMAL',
          decisions: { mq2: false, temperature: false, flame: false, or: false, fusion: false }
        }
      }
    },
    // Trial 2: Actual fire -> Fusion detects at t=5500 (response time = 3500ms)
    {
      metadata: {
        experimentId: 'exp-2',
        groundTruthFire: true,
        status: 'COMPLETED',
        startedAt: 1000,
        referenceStartTime: 2000
      },
      samples: {
        s1: {
          timestamp: 3500,
          sequence: 1,
          status: 'CHECKING',
          decisions: { mq2: true, temperature: false, flame: false, or: true, fusion: false }
        },
        s2: {
          timestamp: 5500,
          sequence: 2,
          status: 'ALARM',
          decisions: { mq2: true, temperature: true, flame: false, or: true, fusion: true }
        }
      }
    },
    // Trial 3: Incomplete trial must NOT be counted as completed accuracy
    {
      metadata: {
        experimentId: 'exp-3',
        groundTruthFire: true,
        status: 'INCOMPLETE',
        startedAt: 1000,
        referenceStartTime: 2000
      },
      samples: {}
    }
  ];

  const metrics = computeResearchMetrics(experiments);
  assert.equal(metrics.evaluatedTrials, 2);
  assert.equal(metrics.incompleteCount, 1);

  // Fusion: TP=1, TN=1, FP=0, FN=0
  const fusion = metrics.methods.fusion;
  assert.equal(fusion.tp, 1);
  assert.equal(fusion.tn, 1);
  assert.equal(fusion.fp, 0);
  assert.equal(fusion.fn, 0);
  assert.equal(fusion.falseAlarmRate, 0);
  assert.equal(fusion.missedDetectionRate, 0);
  assert.equal(fusion.accuracy, 1);
  assert.equal(fusion.avgResponseTimeMs, 3500);

  // OR: TP=1, TN=0, FP=1, FN=0 -> FAR=1.0
  const orMethod = metrics.methods.or;
  assert.equal(orMethod.fp, 1);
  assert.equal(orMethod.falseAlarmRate, 1);
  assert.equal(orMethod.avgResponseTimeMs, 1500);
});

test('Dataset completeness detects sequence gaps and lost samples', () => {
  const ok = verifyDatasetCompleteness(
    { status: 'COMPLETED', lostSamples: 0 },
    [
      { timestamp: 1000, sequence: 1 },
      { timestamp: 2000, sequence: 2 },
      { timestamp: 3000, sequence: 3 }
    ]
  );
  assert.equal(ok.complete, true);
  assert.equal(ok.sequenceGaps, 0);

  const gapped = verifyDatasetCompleteness(
    { status: 'COMPLETED', lostSamples: 0 },
    [
      { timestamp: 1000, sequence: 1 },
      { timestamp: 3000, sequence: 4 }
    ]
  );
  assert.equal(gapped.complete, false);
  assert.equal(gapped.sequenceGaps, 2);

  const evalRes = evaluateExperimentSamples(
    { experimentId: 'exp-x', groundTruthFire: false, startedAt: 1000 },
    [{ timestamp: 1000, sequence: 1, status: 'NORMAL', decisions: { mq2: false, temperature: false, flame: false, or: false, fusion: false } }]
  );
  assert.equal(evalRes.statusCounts.NORMAL, 1);
});
