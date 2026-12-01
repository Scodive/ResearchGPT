// Event granularity for one unweighted binary rate under the declared design.
// Clustered inference, paired differences, weighted rates and power need more information.
export function precisionCheck(plan) {
  if (!plan) return null;
  const testUnits = Math.floor(snapInteger(plan.poolPerArm * plan.testFraction));
  const eligibleUnits = Math.floor(snapInteger(testUnits * plan.eligibleFraction));
  return {
    metric: plan.metric, denominatorUnit: plan.denominatorUnit, independentUnit: plan.independentUnit,
    testUnits, eligibleUnits, oneEventPp: eligibleUnits ? 100 / eligibleUnits : null,
    marginPp: plan.marginPp,
    interpretation: 'Planned counts rounded down at each step. One event changes the raw binary rate by this many percentage points at the fixed denominator. This is not a confidence interval, minimum detectable effect or power calculation.'
  };
}

function snapInteger(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) <= Number.EPSILON * Math.max(1, Math.abs(value)) ? nearest : value;
}
