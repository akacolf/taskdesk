// Preload of the dictation overlay: microphone audio goes to the main process, text and state come back.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dict', {
  on: (ch, fn) => {
    if (!['dict:start', 'dict:stop', 'dict:text', 'dict:state'].includes(ch)) return;
    ipcRenderer.on(ch, (_e, data) => fn(data));
  },
  audio: (pcm, peak) => ipcRenderer.send('dict:audio', { pcm, peak }),
  ended: () => ipcRenderer.send('dict:ended'),
  micError: (message) => ipcRenderer.send('dict:mic-error', String(message)),
  resetAudio: () => ipcRenderer.invoke('dict:reset-audio'),
  devices: (labels) => ipcRenderer.send('dict:devices', Array.isArray(labels) ? labels.map(String) : []),
});
