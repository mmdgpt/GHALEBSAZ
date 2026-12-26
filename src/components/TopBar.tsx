import React, { useState, useRef, useEffect } from 'react';
import {
  Download,
  ChevronDown,
  FileCode2,
  FileText,
  Scissors,
  HardDriveDownload,
  Loader2,
} from 'lucide-react';
import { ClusterSize } from '../cad/types';

export type WorkspaceTab = 'sheet' | 'cluster' | 'dieline';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  activeCutSheetSize: ClusterSize;
  onExportSinglePDF: () => void;
  onExportSingleSVG: () => void;
  onExportCutSheetPDF: () => void;
  onExportCutSheetSVG: () => void;
  onExportSheetPDF: () => void;
  onExportSheetSVG: () => void;
  onDownloadOfflineHTML: () => void;
  isDownloadingOffline?: boolean;
}

const NAV_ITEMS: { id: WorkspaceTab; label: string; mobileLabel: string }[] = [
  { id: 'sheet', label: 'چیدمان در شیت', mobileLabel: 'چیدمان شیت' },
  { id: 'cluster', label: 'شیت بعد از برش', mobileLabel: 'شیت بعد از برش' },
  { id: 'dieline', label: 'طراحی قالب تکی', mobileLabel: 'قالب تکی' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onTabChange,
  activeCutSheetSize,
  onExportSinglePDF,
  onExportSingleSVG,
  onExportCutSheetPDF,
  onExportCutSheetSVG,
  onExportSheetPDF,
  onExportSheetSVG,
  onDownloadOfflineHTML,
  isDownloadingOffline = false,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    if (exportOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [exportOpen]);

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="h-14 px-4 lg:px-6 flex items-center justify-between gap-3 lg:gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onTabChange('sheet');
          }}
          className="text-base lg:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          قالب‌ساز هوشمند
        </a>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="بخش‌های اصلی محیط طراحی"
          className="hidden md:flex items-center gap-6 lg:gap-8 h-full"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative h-full flex items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-blue-700'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 inset-x-0 h-0.5 bg-blue-700"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Offline HTML Download + Export PDF/SVG Menu */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="download-offline-html-btn"
            disabled={isDownloadingOffline}
            onClick={onDownloadOfflineHTML}
            title="دانلود کل برنامه به صورت یک فایل HTML مستقل برای اجرا بدون نیاز به اینترنت"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {isDownloadingOffline ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-700" aria-hidden="true" />
            ) : (
              <HardDriveDownload className="w-4 h-4 shrink-0 text-slate-600" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">نسخه HTML آفلاین</span>
            <span className="sm:hidden">آفلاین</span>
          </button>

          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              data-testid="export-menu-btn"
              onClick={() => setExportOpen((prev) => !prev)}
              aria-expanded={exportOpen}
              aria-haspopup="menu"
              className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>خروجی قالب</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </button>

            {exportOpen && (
              <div
                role="menu"
                className="absolute left-0 mt-2 w-72 bg-white border border-slate-200 rounded-lg shadow-lg py-1.5 z-50"
              >
                <div className="px-3 py-1.5 text-xs font-medium text-slate-500 border-b border-slate-100">
                  فایل کل شیت چیدمان‌شده (مقیاس ۱:۱)
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-sheet-pdf"
                  onClick={() => {
                    onExportSheetPDF();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                    <span>خروجی PDF کل شیت (با اندازه‌گذاری)</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-red-600">PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-sheet-svg"
                  onClick={() => {
                    onExportSheetSVG();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span>خروجی برداری کل شیت</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">SVG</span>
                </button>

                <div className="px-3 py-1.5 mt-1 text-xs font-medium text-slate-500 border-y border-slate-100">
                  فایل شیت بعد از برش (<span className="font-mono" dir="ltr">{activeCutSheetSize}-Up</span> · مقیاس ۱:۱)
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-cutsheet-pdf"
                  onClick={() => {
                    onExportCutSheetPDF();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                    <span>خروجی PDF شیت بعد از برش</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-red-600">PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-cutsheet-svg"
                  onClick={() => {
                    onExportCutSheetSVG();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span>خروجی برداری شیت بعد از برش</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">SVG</span>
                </button>

                <div className="px-3 py-1.5 mt-1 text-xs font-medium text-slate-500 border-y border-slate-100">
                  فایل قالب تکی جعبه (میلی‌متر)
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-single-pdf"
                  onClick={() => {
                    onExportSinglePDF();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                    <span>خروجی PDF قالب تکی (با نام وجه‌ها)</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-red-600">PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-export-single-svg"
                  onClick={() => {
                    onExportSingleSVG();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <span>خروجی برداری قالب تکی</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">SVG</span>
                </button>

                <div className="px-3 py-1.5 mt-1 text-xs font-medium text-slate-500 border-y border-slate-100">
                  نسخه مستقل بدون اینترنت
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-download-offline-html"
                  disabled={isDownloadingOffline}
                  onClick={() => {
                    onDownloadOfflineHTML();
                    setExportOpen(false);
                  }}
                  className="w-full px-3 py-2 text-right text-sm text-slate-800 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer disabled:opacity-60"
                >
                  <span className="flex items-center gap-2">
                    <HardDriveDownload className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
                    <span>دانلود کل برنامه (آفلاین)</span>
                  </span>
                  <span className="font-mono text-xs text-slate-500">HTML</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile horizontal tab strip (only visible below md breakpoint) */}
      <nav
        aria-label="ناوبری موبایل"
        className="md:hidden grid grid-cols-3 border-t border-slate-100 px-2"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative py-2.5 px-1 text-[11px] font-semibold text-center whitespace-nowrap cursor-pointer ${
                isActive ? 'text-blue-700' : 'text-slate-600'
              }`}
            >
              {item.mobileLabel}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 inset-x-1 h-0.5 bg-blue-700"
                />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
