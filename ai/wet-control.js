/**
 * ai/wet-control.js — wet-weather tyre-fit curve (getWetTireFit) and the wet-driving
 * multiplier bundle (computeWetControl), extracted verbatim from controller.js. Keeps its
 * own clamp helpers (controller.js retains its copies — intentional, not deduped).
 */

import { AI_WET_CONTROL } from '../physics/constants.js';

function clamp01(value) { return Math.max(0, Math.min(1, value)); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function lerp(a, b, t) { return a + (b - a) * t; }

function getWetTireFit(compound, wetness, rainIntensity) {
  const rain = clamp01((rainIntensity || 0) / AI_WET_CONTROL.SEVERITY_WEIGHTS.RAIN_INTENSITY_MAX);
  const wet = clamp01(wetness || 0);
  const c = compound || 'MEDIUM';
  const fit = AI_WET_CONTROL.TIRE_FIT;

  if (c === 'INTER') {
    const inter = fit.INTER;
    if (wet < inter.DRY_WETNESS) return lerp(inter.DRY_FIT, inter.DRY_EDGE_FIT, wet / inter.DRY_WETNESS);
    if (wet < inter.OPTIMAL_RANGE_END) return 1.0 - Math.abs(wet - inter.OPTIMAL_WETNESS) * inter.OPTIMAL_FALLOFF;
    return Math.max(inter.HEAVY_MIN_FIT, inter.HEAVY_BASE_FIT - (wet - inter.OPTIMAL_RANGE_END) * inter.HEAVY_FALLOFF);
  }

  if (c === 'WET') {
    const fullWet = fit.WET;
    if (wet < fullWet.DRY_WETNESS && rain < fullWet.MIN_RAIN_FOR_FIT) return fullWet.DRY_FIT;
    if (wet < fullWet.TRANSITION_END_WETNESS) {
      const transitionRange = fullWet.TRANSITION_END_WETNESS - fullWet.DRY_WETNESS;
      return lerp(fullWet.TRANSITION_START_FIT, fullWet.TRANSITION_END_FIT, (wet - fullWet.DRY_WETNESS) / transitionRange);
    }
    return fullWet.OPTIMAL_FIT;
  }

  const slick = fit.SLICK;
  if (wet < slick.DRY_WETNESS && rain < slick.DRY_RAIN) return slick.DRY_FIT;
  if (wet < slick.DAMP_WETNESS) {
    return lerp(slick.DAMP_START_FIT, slick.DAMP_END_FIT, (wet - slick.DRY_WETNESS) / (slick.DAMP_WETNESS - slick.DRY_WETNESS));
  }
  if (wet < slick.WET_WETNESS) {
    return lerp(slick.DAMP_END_FIT, slick.WET_END_FIT, (wet - slick.DAMP_WETNESS) / (slick.WET_WETNESS - slick.DAMP_WETNESS));
  }
  return Math.max(slick.MIN_FIT, slick.WET_END_FIT - (wet - slick.WET_WETNESS) * slick.HEAVY_FALLOFF);
}

export function computeWetControl(weather, compound, skillLevel = 0.8) {
  const wetness = clamp01(weather?.wetness || 0);
  const waterDepth = Math.max(0, weather?.waterDepth || 0);
  const rainIntensity = Math.max(0, weather?.rainIntensity || 0);
  const severityWeights = AI_WET_CONTROL.SEVERITY_WEIGHTS;
  const rain = clamp01(rainIntensity / severityWeights.RAIN_INTENSITY_MAX);
  const depth = clamp01(waterDepth / severityWeights.WATER_DEPTH_REFERENCE_MM);
  const severity = clamp01(
    wetness * severityWeights.WETNESS +
    rain * severityWeights.RAIN +
    depth * severityWeights.WATER_DEPTH
  );
  const skill = clamp01(skillLevel);
  const tireFit = getWetTireFit(compound, wetness, rainIntensity);
  const poorTire = clamp01(1 - tireFit);
  const model = AI_WET_CONTROL.MODEL;
  const skillLoss = (1 - skill) * model.SKILL_LOSS_SCALE;
  const tireLoss = poorTire * (model.TIRE_LOSS_BASE + severity * model.TIRE_LOSS_SEVERITY_SCALE);
  const poor = model.POOR_TIRE;
  const skillPenalty = model.SKILL_LOSS;
  const mult = AI_WET_CONTROL.MULTIPLIERS;

  return {
    wetness,
    waterDepth,
    rainIntensity,
    severity,
    tireFit,
    targetMultiplier: clamp(lerp(mult.TARGET.DRY, mult.TARGET.WET, severity) - skillLoss * skillPenalty.TARGET - poorTire * poor.TARGET, mult.TARGET.MIN, mult.TARGET.MAX),
    cornerMultiplier: clamp(lerp(mult.CORNER.DRY, mult.CORNER.WET, severity) - skillLoss * skillPenalty.CORNER - tireLoss * poor.CORNER_EXTRA, mult.CORNER.MIN, mult.CORNER.MAX),
    decelMultiplier: clamp(lerp(mult.DECEL.DRY, mult.DECEL.WET, severity) - skillLoss * skillPenalty.DECEL - poorTire * poor.DECEL, mult.DECEL.MIN, mult.DECEL.MAX),
    brakingSpeedMultiplier: clamp(lerp(mult.BRAKING_SPEED.DRY, mult.BRAKING_SPEED.WET, severity) - skillLoss * skillPenalty.BRAKING_SPEED - poorTire * poor.BRAKING_SPEED, mult.BRAKING_SPEED.MIN, mult.BRAKING_SPEED.MAX),
    brakingDistanceMultiplier: clamp(lerp(mult.BRAKING_DISTANCE.DRY, mult.BRAKING_DISTANCE.WET, severity) + poorTire * poor.BRAKING_DISTANCE, mult.BRAKING_DISTANCE.MIN, mult.BRAKING_DISTANCE.MAX),
    throttleCapMultiplier: clamp(lerp(mult.THROTTLE_CAP.DRY, mult.THROTTLE_CAP.WET, severity) - skillLoss * skillPenalty.THROTTLE_CAP - poorTire * poor.THROTTLE_CAP, mult.THROTTLE_CAP.MIN, mult.THROTTLE_CAP.MAX),
    throttleSlewMultiplier: clamp(lerp(mult.THROTTLE_SLEW.DRY, mult.THROTTLE_SLEW.WET, severity) - skillLoss * skillPenalty.THROTTLE_SLEW - poorTire * poor.THROTTLE_SLEW, mult.THROTTLE_SLEW.MIN, mult.THROTTLE_SLEW.MAX),
    brakeInputMultiplier: clamp(lerp(mult.BRAKE_INPUT.DRY, mult.BRAKE_INPUT.WET, severity) - poorTire * poor.BRAKE_INPUT, mult.BRAKE_INPUT.MIN, mult.BRAKE_INPUT.MAX),
    steeringLimitMultiplier: clamp(lerp(mult.STEERING_LIMIT.DRY, mult.STEERING_LIMIT.WET, severity) - poorTire * poor.STEERING_LIMIT, mult.STEERING_LIMIT.MIN, mult.STEERING_LIMIT.MAX),
    highSteerThrottleMultiplier: clamp(lerp(mult.HIGH_STEER_THROTTLE.DRY, mult.HIGH_STEER_THROTTLE.WET, severity) - poorTire * poor.HIGH_STEER_THROTTLE, mult.HIGH_STEER_THROTTLE.MIN, mult.HIGH_STEER_THROTTLE.MAX),
    recoverySpeedMultiplier: clamp(lerp(mult.RECOVERY_SPEED.DRY, mult.RECOVERY_SPEED.WET, severity) - poorTire * poor.RECOVERY_SPEED, mult.RECOVERY_SPEED.MIN, mult.RECOVERY_SPEED.MAX),
    racingLineRejoinMultiplier: clamp(lerp(mult.RACING_LINE_REJOIN.DRY, mult.RACING_LINE_REJOIN.WET, severity), mult.RACING_LINE_REJOIN.MIN, mult.RACING_LINE_REJOIN.MAX),
    followingGapMultiplier: 1 + severity * (AI_WET_CONTROL.FOLLOWING_GAP.SEVERITY_SCALE + (1 - skill) * AI_WET_CONTROL.FOLLOWING_GAP.LOW_SKILL_SCALE) + poorTire * poor.FOLLOWING_GAP,
    mistakeMultiplier: 1 + severity * (AI_WET_CONTROL.MISTAKE.SEVERITY_SCALE + (1 - skill) * AI_WET_CONTROL.MISTAKE.LOW_SKILL_SCALE) + poorTire * poor.MISTAKE,
    overtakeAggressionMultiplier: clamp(lerp(mult.OVERTAKE_AGGRESSION.DRY, mult.OVERTAKE_AGGRESSION.WET, severity) - poorTire * poor.OVERTAKE_AGGRESSION, mult.OVERTAKE_AGGRESSION.MIN, mult.OVERTAKE_AGGRESSION.MAX),
  };
}
