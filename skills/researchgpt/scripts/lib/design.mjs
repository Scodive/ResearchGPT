const comparison = 'For a comparative claim, name the strongest simple alternative that could explain the gain. Specify how to run it with the same available inputs, tuning split, decision opportunities and resource allowance. Include the closest relevant published method or a fair adaptation when it tests the same claim. Ground distinct prior-work claims in their own cited passages. Isolate the proposed change and measure actual resource use. When selecting from candidates, consider a control matched on pool size or other selection opportunities if these could explain the ranking.';

const feasibility = 'For a quantitative primary endpoint, specify its numerator and eligible denominator when it is a rate, the independent sampling unit, and how pairing, repeated observations, exclusions and missing outcomes enter the estimate. Distinguish design targets from observations. For a fixed-denominator unweighted binary rate with d eligible observations, one changed binary outcome moves it by 100/d percentage points. If the design provides a denominator, show the arithmetic with its inputs, rounding and units; mark a denominator derived from a planned coverage or split as conditional. This event increment is neither a detectable effect nor a power calculation. For weighted, continuous or clustered estimates use the appropriate variance or design-based calculation. Support any power or sample-size claim with explicit assumptions about variation, clustering or paired discordance as applicable, target effect, alpha and desired power. Where inputs are missing, identify the pilot measurement and what decision it would change.';

const orientation = {
  outline: 'Integrate the key control and feasibility question in the section purposes. Set precisionPlan only when the available design supports an unweighted binary rate with one outcome per eligible denominator unit per arm. Use null when counts or fractions have no basis.',
  paper: 'When context.precisionCheck is present, use its planning assumptions, nominal denominator and oneEventPp for the described endpoint. A zero nominal denominator yields no percentage. Write the executable comparison and its decision rule concisely in the relevant method and evaluation paragraphs. If a fitted score will drive a thresholded decision, specify its scale, how the threshold is frozen, and whether its training target matches the deployed decision.',
  review: 'Compare the manuscript with context.precisionCheck when supplied. If its pool or denominator no longer describes the endpoint, flag that mismatch. Check the actual comparison, recompute any stated rate resolution or sample-size arithmetic, and check that the decision rule tests the claim being made. Correct unsupported numerical precision, hidden denominator changes or a baseline with extra access. Keep genuinely unknown feasibility visible in the limitations. Phrase manuscript and review comments for a reader, using ordinary scientific language instead of schema field names.'
};

export function designInstruction(stage) {
  if (!Object.hasOwn(orientation, stage)) return '';
  return [
    orientation[stage],
    comparison,
    feasibility,
    'For qualitative or theoretical work, use the relevant rival explanation, contrasting case or counterexample and state the scope of the argument. Include numerical design checks only when the research question warrants them. Use the existing artifact fields.'
  ].join(' ');
}
