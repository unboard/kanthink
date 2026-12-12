/**
 * The Theater's stage: runs a model-built animation (see BUILD_PROMPT in
 * app/api/theater/route.ts for the contract) in a sandboxed iframe and records it.
 *
 * The iframe plays it at real time while MediaRecorder takes the canvas and the
 * WebAudio soundtrack together, then posts the file back. It's sandboxed with
 * scripts only, so the model's code can't reach the page, the session or the network
 * beyond three.js.
 */

export type StageMessage =
  | { type: 'theater:ready' }
  | { type: 'theater:progress'; t: number }
  | { type: 'theater:done'; blob: Blob; mime: string }
  | { type: 'theater:error'; message: string }

export function stageDoc(code: string, seconds: number, aspect: '16:9' | '9:16'): string {
  const [w, h] = aspect === '9:16' ? [720, 1280] : [1280, 720]
  // Imports must lead a module, so the model's code goes first and the runner after it.
  const runner = `
;(async () => {
  const post = (m) => parent.postMessage(m, '*');
  try {
    const canvas = document.getElementById('c');
    const audio = new AudioContext();
    const out = audio.createGain();
    const tap = audio.createMediaStreamDestination();
    out.connect(tap);
    out.connect(audio.destination);
    const duration = ${seconds};
    const scene = await setup({ canvas, width: ${w}, height: ${h}, duration, audio, out });
    if (!scene || typeof scene.draw !== 'function') throw new Error('setup() did not return { draw }');
    scene.draw(0);
    post({ type: 'theater:ready' });
    await new Promise((go) => addEventListener('message', (e) => { if (e.data === 'theater:roll') go(); }));
    await audio.resume().catch(() => {});
    const stream = canvas.captureStream(30);
    for (const t of tap.stream.getAudioTracks()) stream.addTrack(t);
    const types = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8000000 } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => { const type = rec.mimeType || mime || 'video/webm'; post({ type: 'theater:done', blob: new Blob(chunks, { type }), mime: type }); };
    rec.start(500);
    if (typeof scene.play === 'function') { try { scene.play(audio.currentTime + 0.05); } catch (e) { console.error(e); } }
    const t0 = performance.now();
    let lastPost = 0;
    const frame = (now) => {
      const t = Math.min(duration, (now - t0) / 1000);
      try { scene.draw(t); } catch (e) { rec.stop(); post({ type: 'theater:error', message: 'draw(' + t.toFixed(2) + ') failed: ' + (e && e.message || e) }); return; }
      if (t - lastPost > 0.25) { lastPost = t; post({ type: 'theater:progress', t }); }
      if (t < duration) requestAnimationFrame(frame);
      else setTimeout(() => rec.stop(), 150);
    };
    requestAnimationFrame(frame);
  } catch (e) {
    post({ type: 'theater:error', message: String(e && e.message || e) });
  }
})();
`
  const body = `${code}\n${runner}`.replace(/<\/script/gi, '<\\/script')
  return `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"https://esm.sh/three@0.183.0"}}</script>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}canvas{display:block;width:100%;height:100%;object-fit:contain}</style>
</head><body><canvas id="c" width="${w}" height="${h}"></canvas>
<script>addEventListener('error',(e)=>parent.postMessage({type:'theater:error',message:String(e.message||e.error||'error')},'*'));addEventListener('unhandledrejection',(e)=>parent.postMessage({type:'theater:error',message:String(e.reason&&e.reason.message||e.reason)},'*'));</script>
<script type="module">${body}</script>
</body></html>`
}
