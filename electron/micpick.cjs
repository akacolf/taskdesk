// Which input to try when the one in use is silent (an idle USB receiver, a muted headset). Pure; the overlay page
// loads it as a plain script and electron/micpick.test.cjs runs the same file.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.micpick = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** The next real audio input that was not tried yet; the system aliases 'default' and 'communications' repeat another one. */
  function nextDevice(devices, tried) {
    const seen = new Set(tried);
    return (
      devices.find((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && !seen.has(d.deviceId)) || null
    );
  }
  /** Settings › Voice › Microphone: the device id of the first entry of `order` (microphone labels, "default" for the
   *  system's) that is connected, or null for the system default. The same rule as firstMic in web/mics.ts; both run
   *  web/mics.cases.json. */
  function firstMic(order, devices) {
    const real = devices.filter((d) => d.kind === 'audioinput' && d.label && d.deviceId !== 'default' && d.deviceId !== 'communications');
    for (const entry of order || []) {
      if (entry === 'default') return null;
      const d = real.find((x) => x.label === entry);
      if (d) return d.deviceId;
    }
    return null;
  }
  return { nextDevice, firstMic };
});
