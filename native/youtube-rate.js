// Installed only in the official no-cookie embed, never in arbitrary pages. No native bridge.
(function (appOrigin) {
  if (self === top || !location.pathname.startsWith('/embed/')) return;
  let rate;
  let lastTime = 0;
  const playingAd = () => document.querySelector('.ad-showing,.ad-interrupting');
  function report(video) {
    if (!video || playingAd() || !Number.isFinite(video.duration)) return;
    parent.postMessage({ event: 'liteview:media', info: {
      playbackRate: video.playbackRate, currentTime: video.currentTime, duration: video.duration,
      playerState: video.ended ? 0 : video.paused ? 2 : 1,
    } }, appOrigin);
  }
  function apply() {
    const video = document.querySelector('video');
    if (!rate || !video || playingAd()) return;
    try {
      video.preservesPitch = true;
      if (Math.abs(video.playbackRate - rate) > 0.005) video.playbackRate = rate;
      report(video);
    } catch { /* use the IFrame API's supported speed */ }
  }
  addEventListener('message', (event) => {
    if (event.source !== parent || event.origin !== appOrigin || typeof event.data !== 'string') return;
    let request;
    try { request = JSON.parse(event.data); } catch { return; }
    if (request?.event !== 'liteview:rate' || !Number.isFinite(request.rate) || request.rate < 0.25 || request.rate > 4) return;
    rate = request.rate;
    setTimeout(apply, 0);
  });
  for (const name of ['loadedmetadata', 'playing']) document.addEventListener(name, apply, true);
  for (const name of ['timeupdate', 'pause', 'ended', 'seeked', 'ratechange']) {
    document.addEventListener(name, (event) => {
      if (!(event.target instanceof HTMLVideoElement) || !rate) return;
      const now = Date.now();
      if (name === 'timeupdate' && now - lastTime < 800) return;
      lastTime = now;
      report(event.target);
    }, true);
  }
})
