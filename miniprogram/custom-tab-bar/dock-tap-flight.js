// Tap poses sampled from the three slow-motion references. Times are in
// real-time milliseconds. Each triple is [distance travelled, width, height],
// normalized to the trip length and the resting capsule respectively.
const samples = [
  // ms   adjacent                third icon               fourth icon          clear glass
  [  0, [0,     1,    1   ], [0,     1,    1   ], [0,     1,    1   ], 0   ],
  [ 17, [.025,  1.02, 1.03], [.028,  1.02, 1.03], [.04,   1.02, 1.03], .05 ],
  [ 50, [.17,   1.09, 1.08], [.18,   1.10, 1.07], [.20,   1.10, 1.07], .26 ],
  [ 83, [.36,   1.19, 1.10], [.40,   1.21, 1.10], [.42,   1.22, 1.10], .57 ],
  [117, [.54,   1.27, 1.10], [.60,   1.29, 1.10], [.63,   1.30, 1.10], .85 ],
  [150, [.69,   1.30, 1.11], [.75,   1.34, 1.11], [.78,   1.34, 1.11], 1   ],
  [200, [.855,  1.25, 1.17], [.89,   1.27, 1.17], [.905,  1.26, 1.17], 1   ],
  [250, [.96,   1.13, 1.23], [.975,  1.13, 1.24], [.98,   1.12, 1.23], .99 ],
  [300, [1.018,  .99, 1.26], [1.018,  .97, 1.25], [1.015,  .95, 1.24], .87 ],
  [350, [1.055,  .93, 1.24], [1.037,  .87, 1.24], [1.031,  .83, 1.23], .69 ],
  [400, [1.063,  .92, 1.20], [1.041,  .84, 1.21], [1.034,  .82, 1.21], .47 ],
  [433, [1.058,  .92, 1.16], [1.037,  .85, 1.18], [1.031,  .83, 1.18], .08 ],
  [500, [1.039,  .95, 1.09], [1.025,  .91, 1.11], [1.024,  .89, 1.12], 0   ],
  [600, [1.014,  .98, 1.03], [1.012,  .97, 1.04], [1.011,  .96, 1.05], 0   ],
  [740, [1,     1,    1   ], [1,     1,    1   ], [1,     1,    1   ], 0   ],
];

const duration = samples[samples.length - 1][0];
const HANDOFF_WAIT_LIMIT_MS = 1000;

function mix(a, b, t) {
  return a + (b - a) * t;
}

// Hermite tangents in units/ms. A turning point or a plateau has zero
// velocity, so interpolation cannot introduce an extra bounce.
function makeTrack(values) {
  const slopes = values.slice(1).map((value, i) =>
    (value - values[i]) / (samples[i + 1][0] - samples[i][0]));
  const tangents = values.map((_, i) => {
    const left = slopes[i - 1], right = slopes[i];
    return left * right > 0 ? 2 * left * right / (left + right) : 0;
  });
  return (i, t, span) => {
    const blend = t * t * (3 - 2 * t);
    return mix(values[i], values[i + 1], blend) +
      span * t * (1 - t) * ((1 - t) * tangents[i] - t * tangents[i + 1]);
  };
}

const profiles = [1, 2, 3].map(column =>
  [0, 1, 2].map(axis => makeTrack(samples.map(row => row[column][axis]))));
const glassTrack = makeTrack(samples.map(row => row[4]));

function slotPosition(index, publishSlot) {
  return (index < publishSlot ? index : index + 1) * 100;
}

function restingPose(position, gesture) {
  return { position, scaleX: 1, scaleY: 1, lift: 0, glassMix: 0, active: false, gesture };
}

function createTapFlight(now) {
  let flight = null;

  function start(targetIndex, publishSlot, itemCount, currentPose, time = now(), waiting = false) {
    const target = slotPosition(targetIndex, publishSlot);
    const from = { ...restingPose(target, 'idle'), ...currentPose };
    const distance = Math.abs(target - from.position);
    // The dock has a publish button between tabs two and three. Measure the
    // reference journeys on that layout, including the intervening slot.
    const middle = slotPosition(itemCount - 2, publishSlot);
    const far = slotPosition(itemCount - 1, publishSlot);
    const pair = distance <= middle ? 0 : 1;
    const weight = pair === 0 ? (distance - 100) / (middle - 100) :
      (distance - middle) / (far - middle);
    flight = {
      targetIndex,
      from,
      target,
      time: waiting ? null : time,
      queuedAt: time,
      pair,
      weight: Math.min(1, Math.max(0, weight)),
    };
    return duration;
  }

  function resume(time = now()) {
    if (!flight || flight.time !== null) return false;
    flight.time = time;
    return true;
  }

  function read(selectedIndex, publishSlot, time = now()) {
    const defaultPos = slotPosition(Math.max(0, selectedIndex), publishSlot);
    if (!flight) return restingPose(defaultPos, 'idle');
    const { from, target, time: startedAt, queuedAt, pair, weight } = flight;
    if (startedAt === null) {
      if (time - queuedAt < HANDOFF_WAIT_LIMIT_MS) {
        return {
          position: from.position,
          scaleX: from.scaleX,
          scaleY: from.scaleY,
          lift: from.lift,
          glassMix: from.glassMix,
          active: false,
          waiting: true,
          gesture: 'tap',
          direction: target >= from.position ? 1 : -1,
        };
      }
      flight = null;
      return restingPose(defaultPos, 'idle');
    }
    const elapsed = Math.max(0, time - startedAt);
    if (elapsed >= duration) {
      flight = null;
      return restingPose(target, 'tap');
    }
    const i = samples.findIndex(row => row[0] > elapsed) - 1;
    const span = samples[i + 1][0] - samples[i][0];
    const t = (elapsed - samples[i][0]) / span;
    function axis(index) {
      return mix(profiles[pair][index](i, t, span), profiles[pair + 1][index](i, t, span), weight);
    }
    // Carry the visible deformation and material through an interrupted tap.
    const u = Math.min(1, elapsed / 150);
    const carry = 1 - u * u * (3 - 2 * u);
    const height = axis(2);
    const glass = glassTrack(i, t, span);
    return {
      position: mix(from.position, target, axis(0)),
      scaleX: axis(1) + (from.scaleX - 1) * carry,
      scaleY: height + (from.scaleY - 1) * carry,
      lift: Math.min(1, (height - 1) / .26 + from.lift * carry),
      glassMix: glass + (1 - glass) * from.glassMix * carry,
      active: true,
      gesture: 'tap',
      direction: target >= from.position ? 1 : -1,
    };
  }

  return {
    start, resume, read,
    isActive: () => Boolean(flight),
    reset() { flight = null; },
  };
}

module.exports = { createTapFlight, slotPosition, TAP_DURATION: duration };
