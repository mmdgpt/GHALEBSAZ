const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('ghalebsazDesktop', {
  isDesktop: true,
  platform: process.platform,
});
