// GET /api/task?id= -> {state: "waiting"|"success"|"fail", imageDataUrl?, error?}
// One short status check per call; the page polls. Nothing is held open.
import { HttpError, text } from './_http.js';
import { route, runAi, taskInfo, fetchResultImage, hideKey, KieError } from './_kie.js';

export async function handle(body, deps) {
  return runAi(deps, async () => {
    const id = body && body.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new HttpError(400, 'A task id is required.');
    const info = await taskInfo(id, deps);
    if (info.state === 'fail') {
      // failMsg is the one piece of upstream wording passed on. Take the key out of the
      // whole message first: shortening first could cut a key in two and leave half of it.
      return { status: 200, json: { state: 'fail', error: text(hideKey(info.failMsg, deps.env)) || 'The AI service could not make this drawing.' } };
    }
    if (info.state !== 'success') return { status: 200, json: { state: 'waiting' } };
    if (!info.resultUrls.length) throw new KieError(200, 'The AI service finished but returned no drawing. Try again.');
    const imageDataUrl = await fetchResultImage(info.resultUrls[0], deps);
    return { status: 200, json: { state: 'success', imageDataUrl } };
  });
}

export default route({ method: 'GET', handle });
