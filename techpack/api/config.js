// GET /api/config — tells the page whether the AI buttons can be used. Never gated,
// never returns the key or the passcode, only whether each is set.
import { route, kieEnabled, FLAT_COST_NOTE } from './_kie.js';

export async function handle(_body, deps) {
  const env = (deps && deps.env) || {};
  return { status: 200, json: { ai: kieEnabled(env), passcodeRequired: !!env.TECHPACK_PASSCODE, flatCostNote: FLAT_COST_NOTE } };
}

export default route({ method: 'GET', ai: false, handle });
