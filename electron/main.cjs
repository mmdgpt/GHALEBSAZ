const { app, BrowserWindow, Menu, dialog, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_TITLE = 'قالب‌ساز هوشمند | طراحی قالب جعبه و چیدمان بهینه مقوا';

let mainWindow = null;

function resolveIndexHtmlPath() {
  const packagedPath = path.join(__dirname, 'app-dist', 'index.html');
  if (fs.existsSync(packagedPath)) {
    return packagedPath;
  }
  const rootDistPath = path.join(__dirname, '..', 'dist', 'index.html');
  if (fs.existsSync(rootDistPath)) {
    return rootDistPath;
  }
  return packagedPath;
}

function getFileFilters(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  if (ext === '.pdf') {
    return [{ name: 'فایل نقشه PDF (مقیاس ۱:۱)', extensions: ['pdf'] }];
  }
  if (ext === '.svg') {
    return [{ name: 'فایل برداری SVG', extensions: ['svg'] }];
  }
  if (ext === '.html' || ext === '.htm') {
    return [{ name: 'نسخه HTML آفلاین', extensions: ['html'] }];
  }
  return [{ name: 'همه فایل‌ها', extensions: ['*'] }];
}

function buildAppMenu() {
  const template = [
    {
      label: 'فایل',
      submenu: [
        {
          label: 'بارگذاری مجدد برنامه',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (mainWindow) mainWindow.webContents.reload();
          },
        },
        { type: 'separator' },
        {
          label: 'خروج',
          accelerator: 'Alt+F4',
          role: 'quit',
        },
      ],
    },
    {
      label: 'ویرایش',
      submenu: [
        { label: 'بازگشت', role: 'undo' },
        { label: 'انجام مجدد', role: 'redo' },
        { type: 'separator' },
        { label: 'برش', role: 'cut' },
        { label: 'کپی', role: 'copy' },
        { label: 'جای‌گذاری', role: 'paste' },
        { label: 'انتخاب همه', role: 'selectAll' },
      ],
    },
    {
      label: 'نمایش',
      submenu: [
        { label: 'بزرگ‌نمایی', accelerator: 'CmdOrCtrl+Plus', role: 'zoomIn' },
        { label: 'کوچک‌نمایی', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { label: 'اندازه اصلی', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
        { type: 'separator' },
        { label: 'تمام‌صفحه', accelerator: 'F11', role: 'togglefullscreen' },
      ],
    },
    {
      label: 'راهنما',
      submenu: [
        {
          label: 'درباره قالب‌ساز هوشمند',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'درباره قالب‌ساز هوشمند',
              message: 'قالب‌ساز هوشمند — نسخه دسکتاپ ویندوز',
              detail:
                'طراحی دقیق قالب جعبه (دو درب دارویی ECMA A20.20، ته قفلی ECMA A21.20، لاک باتم ECMA A60.20)، چیدمان بهینه شیت بعد از برش و خروجی برداری PDF و SVG با مقیاس ۱:۱ میلی‌متر.',
              buttons: ['بستن'],
            });
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    backgroundColor: '#f8fafc',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const indexPath = resolveIndexHtmlPath();
  mainWindow.loadFile(indexPath);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupDownloadHandler() {
  session.defaultSession.on('will-download', (_event, item) => {
    const suggestedName = item.getFilename() || 'ghalebsaz-export.pdf';
    const defaultDir = app.getPath('downloads');
    item.setSaveDialogOptions({
      title: 'ذخیره فایل خروجی قالب‌ساز هوشمند',
      defaultPath: path.join(defaultDir, suggestedName),
      filters: getFileFilters(suggestedName),
    });
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    buildAppMenu();
    setupDownloadHandler();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
