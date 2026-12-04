/**
 * Changsha Mahjong opening small-win (`opening_hu` / 起手小胡) setup phase.
 *
 * After dealing (dealer 14 tiles, other seats 13 tiles) and before the first
 * discard, any seat holding 大四喜, 板板胡, 缺一色, or 六六顺 may claim immediate
 * small-win bonus points from the other three seats. Crucially, the hand does
 * NOT end: tiles stay intact and normal play proceeds from the dealer.
 */

import {
  detectOpeningHuPatterns,
  computeOpeningHuSettlement,
} from './rules.mjs';

export function createOpeningHuPhase() {
  const phaseDef = {
    id: 'opening_hu',
    title: '长沙起手小胡',

    isEnabled(state) {
      return state.config.enableOpeningHu !== false;
    },

    init(state) {
      const eligibleBySeat = {};
      for (let s = 0; s < state.seats; s += 1) {
        const p = state.players[s];
        const openingTiles = p.drawnTile ? [...p.hand, p.drawnTile] : [...p.hand];
        const detected = detectOpeningHuPatterns(openingTiles);
        if (detected.eligible) {
          // Store only pattern summary metadata (never raw concealed tile objects)
          eligibleBySeat[s] = {
            units: detected.units,
            patterns: [...detected.patterns],
            patternLabels: [...detected.patternLabels],
          };
        }
      }

      state.phaseState.opening_hu = {
        eligibleBySeat,
        decided: {},
        claims: [],
        completed: Object.keys(eligibleBySeat).length === 0,
      };
    },

    actors(state) {
      const ps = state.phaseState.opening_hu;
      if (!ps || ps.completed) return [];
      const acting = [];
      for (let s = 0; s < state.seats; s += 1) {
        if (ps.eligibleBySeat[s] && !(s in ps.decided)) {
          acting.push(s);
        }
      }
      return acting;
    },

    legal(state, seat) {
      const ps = state.phaseState.opening_hu;
      if (!ps || ps.completed) return [];
      const info = ps.eligibleBySeat[seat];
      if (!info || seat in ps.decided) return [];

      const deltas = computeOpeningHuSettlement(
        seat,
        info.units,
        state.dealer,
        state.config.basePoint,
      );
      const expectedGain = deltas[seat];

      return [
        {
          id: 'claim_opening_hu',
          type: 'opening_hu',
          label: `申报起手小胡：${info.patternLabels.join('、')}（+${expectedGain}分，继续行牌）`,
          patterns: [...info.patterns],
          patternLabels: [...info.patternLabels],
          claimUnits: info.units,
          expectedGain,
          changshaTag: 'opening_hu_claim',
        },
        {
          id: 'pass_opening_hu',
          type: 'pass',
          label: '跳过起手小胡（隐藏手牌继续）',
          patterns: [...info.patterns],
          patternLabels: [...info.patternLabels],
          claimUnits: info.units,
          expectedGain: 0,
          changshaTag: 'opening_hu_pass',
        },
      ];
    },

    apply(state, seat, actionId) {
      const ps = state.phaseState.opening_hu;
      if (!ps || ps.completed) {
        throw new Error('opening_hu phase is not active');
      }
      const info = ps.eligibleBySeat[seat];
      if (!info || seat in ps.decided) {
        throw new Error(`Seat ${seat} has no pending opening_hu decision`);
      }
      if (actionId !== 'claim_opening_hu' && actionId !== 'pass_opening_hu') {
        throw new Error(`Illegal opening_hu action "${String(actionId)}" for seat ${seat}`);
      }

      ps.decided[seat] = actionId;

      if (actionId === 'claim_opening_hu') {
        const deltas = computeOpeningHuSettlement(
          seat,
          info.units,
          state.dealer,
          state.config.basePoint,
        );
        for (let s = 0; s < state.seats; s += 1) {
          state.players[s].score += deltas[s];
          state.variantState.openingHuDeltas[s] += deltas[s];
        }

        const record = {
          seat,
          patterns: [...info.patterns],
          patternLabels: [...info.patternLabels],
          units: info.units,
          scoreDeltas: [...deltas],
          continuesPlay: true,
        };
        ps.claims.push(record);
        state.variantState.openingHuClaims.push(structuredClone(record));

        state.events.push({
          type: 'opening_hu',
          turn: state.turnNumber,
          seat,
          patterns: [...info.patterns],
          patternLabels: [...info.patternLabels],
          units: info.units,
          scoreDeltas: [...deltas],
          continuesPlay: true,
        });
      } else {
        // Deliberately omit secret pattern names on pass to prevent information leakage
        state.events.push({
          type: 'opening_hu_pass',
          turn: state.turnNumber,
          seat,
        });
      }

      const remaining = phaseDef.actors(state);
      if (remaining.length === 0) {
        ps.completed = true;
        state.events.push({
          type: 'opening_hu_completed',
          turn: state.turnNumber,
          claimCount: ps.claims.length,
          continuesPlay: true,
        });
        return { done: true };
      }

      return { done: false };
    },
  };

  return phaseDef;
}
