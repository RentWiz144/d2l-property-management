// GET /api/config — tells the page whether the AI buttons can be used, and if a key is
// there but they still cannot, why. Never gated, never returns the key or the passcode,
// only whether each is set.
import { route, kieEnabled, passcodeMissing, NO_PASSCODE, FLAT_COST_NOTE } from './_kie.js';

export async function handle(_body, deps) {
  const env = (deps && deps.env) || {};
  const blocked = kieEnabled(env) && passcodeMissing(env);
  return {
    status: 200,
    json: {
      ai: kieEnabled(env) && !blocked,
      passcodeRequired: !!env.TECHPACK_PASSCODE,
      aiBlockedReason: blocked ? NO_PASSCODE : null,
      flatCostNote: FLAT_COST_NOTE,
    },
  };
}

export default route({ method: 'GET', ai: false, handle });
