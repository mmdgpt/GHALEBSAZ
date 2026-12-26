/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import {
  BoxParams,
  ClusterPattern,
  ClusterSize,
  GroupImpositionMode,
  SheetMargins,
  StandardSheet,
} from './cad/types';
import { BOX_TYPE_META, STANDARD_SHEETS } from './cad/standardSheets';
import { generateDieLine } from './cad/dielineGenerator';
import {
  compareAllStandardSheetsGrouped,
  generateClusterPatterns,
  optimizeGroupedSheetNesting,
} from './cad/nestingEngine';
import {
  buildCutSheetExportData,
  generateCutSheetSVG,
  generateSheetLayoutSVG,
  generateSingleDieLineSVG,
  triggerFileDownload,
} from './cad/exporter';
import {
  generateCutSheetPDF,
  generateSheetLayoutPDF,
  generateSingleDieLinePDF,
} from './cad/pdfExporter';
import {
  generateOfflineAppHtml,
  readInitialOfflineState,
} from './cad/offlineHtml';
import { TopBar, WorkspaceTab } from './components/TopBar';
import { ControlSidebar } from './components/ControlSidebar';
import { DieLineCanvas } from './components/DieLineCanvas';
import { SheetImpositionView } from './components/SheetImpositionView';
import { MultiUpClusterView } from './components/MultiUpClusterView';

const INITIAL_PARAMS: BoxParams = {
  boxType: 'pharma-rte',
  ...BOX_TYPE_META['pharma-rte'].defaultParams,
};

const INITIAL_SHEET: StandardSheet =
  STANDARD_SHEETS.find((s) => s.id === 'duplex-70x100') ?? STANDARD_SHEETS[0];

const INITIAL_MARGINS: SheetMargins = {
  gripperMm: 14,
  gripperEdge: 'width',
  sideMarginMm: 10,
  knifeGapMm: 4,
  allowMixedRotation: true,
  smartOutwardGlueFlap: true,
};

export default function App() {
  const initialOffline = useMemo(() => readInitialOfflineState(), []);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    initialOffline?.activeTab ?? 'sheet'
  );
  const [params, setParams] = useState<BoxParams>(
    initialOffline?.params ? { ...INITIAL_PARAMS, ...initialOffline.params } : INITIAL_PARAMS
  );
  const [selectedSheet, setSelectedSheet] = useState<StandardSheet>(() => {
    if (initialOffline?.selectedSheetId) {
      return (
        STANDARD_SHEETS.find((s) => s.id === initialOffline.selectedSheetId) ??
        INITIAL_SHEET
      );
    }
    return INITIAL_SHEET;
  });
  const [margins, setMargins] = useState<SheetMargins>(
    initialOffline?.margins ? { ...INITIAL_MARGINS, ...initialOffline.margins } : INITIAL_MARGINS
  );
  const [groupMode, setGroupMode] = useState<GroupImpositionMode>(
    initialOffline?.groupMode ?? 'auto'
  );
  const [selectedClusterSize, setSelectedClusterSize] = useState<ClusterSize>(
    initialOffline?.selectedClusterSize ?? 2
  );
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isDownloadingOffline, setIsDownloadingOffline] = useState(false);

  const geom = useMemo(() => generateDieLine(params), [params]);

  const clusters = useMemo(
    () =>
      generateClusterPatterns(
        geom,
        margins.knifeGapMm,
        margins.smartOutwardGlueFlap
      ),
    [geom, margins.knifeGapMm, margins.smartOutwardGlueFlap]
  );

  const nesting = useMemo(
    () =>
      optimizeGroupedSheetNesting(
        geom,
        selectedSheet,
        margins,
        groupMode,
        clusters
      ),
    [geom, selectedSheet, margins, groupMode, clusters]
  );

  const selectedClusterParentPreview = useMemo(
    () =>
      optimizeGroupedSheetNesting(
        geom,
        selectedSheet,
        margins,
        selectedClusterSize,
        clusters
      ),
    [geom, selectedSheet, margins, selectedClusterSize, clusters]
  );

  const comparisonRows = useMemo(
    () =>
      compareAllStandardSheetsGrouped(
        geom,
        STANDARD_SHEETS,
        margins,
        groupMode,
        clusters
      ),
    [geom, margins, groupMode, clusters]
  );

  const recommendedSheetId =
    comparisonRows[0]?.result.count > 0 ? comparisonRows[0].sheet.id : '';

  const showExportFeedback = (message: string) => {
    setExportNotice(message);
    window.setTimeout(() => {
      setExportNotice((prev) => (prev === message ? null : prev));
    }, 3200);
  };

  const fileSlug = `${geom.params.boxType}-${geom.params.length}x${geom.params.width}x${geom.params.height}mm`;

  const activeCutSheetSize: ClusterSize =
    activeTab === 'cluster'
      ? selectedClusterSize
      : nesting.groupSizeUsed && nesting.groupSizeUsed !== 1
      ? nesting.groupSizeUsed
      : selectedClusterSize;

  const activeCutSheetCluster: ClusterPattern =
    clusters.find((c) => c.size === activeCutSheetSize) ?? clusters[0];

  const handleExportSinglePDF = () => {
    const pdfBytes = generateSingleDieLinePDF(geom);
    triggerFileDownload(pdfBytes, `dieline-${fileSlug}.pdf`, 'application/pdf');
    showExportFeedback('فایل PDF قالب تکی با اندازه‌گذاری و نام وجه‌ها دانلود شد');
  };

  const handleExportSingleSVG = () => {
    const content = generateSingleDieLineSVG(geom);
    triggerFileDownload(content, `dieline-${fileSlug}.svg`, 'image/svg+xml');
    showExportFeedback('فایل برداری قالب تکی (SVG) دانلود شد');
  };

  const handleExportCutSheetPDF = (targetCluster?: ClusterPattern) => {
    const cluster = targetCluster ?? activeCutSheetCluster;
    if (!cluster) return;
    const { cutWidthMm, cutHeightMm } = buildCutSheetExportData(cluster, margins);
    const pdfBytes = generateCutSheetPDF(geom, cluster, margins);
    triggerFileDownload(
      pdfBytes,
      `cut-sheet-${cluster.size}up-${cutWidthMm}x${cutHeightMm}mm-${fileSlug}.pdf`,
      'application/pdf'
    );
    showExportFeedback(
      `فایل PDF شیت بعد از برش (${cluster.size}-Up · ${cutWidthMm}×${cutHeightMm} mm) با اندازه‌گذاری و نام وجه‌ها دانلود شد`
    );
  };

  const handleExportCutSheetSVG = (targetCluster?: ClusterPattern) => {
    const cluster = targetCluster ?? activeCutSheetCluster;
    if (!cluster) return;
    const { cutWidthMm, cutHeightMm } = buildCutSheetExportData(cluster, margins);
    const content = generateCutSheetSVG(geom, cluster, margins);
    triggerFileDownload(
      content,
      `cut-sheet-${cluster.size}up-${cutWidthMm}x${cutHeightMm}mm-${fileSlug}.svg`,
      'image/svg+xml'
    );
    showExportFeedback(
      `فایل برداری شیت بعد از برش (${cluster.size}-Up · ${cutWidthMm}×${cutHeightMm} mm) دانلود شد`
    );
  };

  const handleExportSheetPDF = () => {
    const pdfBytes = generateSheetLayoutPDF(geom, nesting);
    triggerFileDownload(
      pdfBytes,
      `sheet-${selectedSheet.widthCm}x${selectedSheet.heightCm}cm-${nesting.count}up-${fileSlug}.pdf`,
      'application/pdf'
    );
    showExportFeedback(
      `فایل PDF کل شیت (${nesting.count} عددی) با اندازه‌گذاری، خطوط گیوتین و نام وجه‌ها دانلود شد`
    );
  };

  const handleExportSheetSVG = () => {
    const content = generateSheetLayoutSVG(geom, nesting);
    triggerFileDownload(
      content,
      `sheet-${selectedSheet.widthCm}x${selectedSheet.heightCm}cm-${nesting.count}up-${fileSlug}.svg`,
      'image/svg+xml'
    );
    showExportFeedback(`فایل برداری کل شیت (${nesting.count} عددی) دانلود شد`);
  };

  const handleGroupModeChange = (mode: GroupImpositionMode) => {
    setGroupMode(mode);
    if (mode !== 'auto') {
      setSelectedClusterSize(mode);
    }
  };

  const handleApplyClusterToParentSheet = (size: ClusterSize) => {
    setSelectedClusterSize(size);
    setGroupMode(size);
    setActiveTab('sheet');
  };

  const handleOpenCutSheetTab = () => {
    if (nesting.groupSizeUsed && nesting.groupSizeUsed !== 1) {
      setSelectedClusterSize(nesting.groupSizeUsed);
    }
    setActiveTab('cluster');
  };

  const handleDownloadOfflineHTML = async () => {
    if (isDownloadingOffline) return;
    setIsDownloadingOffline(true);
    try {
      const html = await generateOfflineAppHtml({
        activeTab,
        params,
        selectedSheetId: selectedSheet.id,
        margins,
        groupMode,
        selectedClusterSize,
      });
      triggerFileDownload(
        html,
        `ghalebsaz-hoshmand-offline.html`,
        'text/html;charset=utf-8'
      );
      showExportFeedback(
        'نسخه کامل HTML آفلاین دانلود شد — بدون نیاز به اینترنت در مرورگر اجرا می‌شود'
      );
    } catch {
      showExportFeedback('خطا در آماده‌سازی فایل آفلاین — لطفاً دوباره تلاش کنید');
    } finally {
      setIsDownloadingOffline(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        activeCutSheetSize={activeCutSheetSize}
        onExportSinglePDF={handleExportSinglePDF}
        onExportSingleSVG={handleExportSingleSVG}
        onExportCutSheetPDF={() => handleExportCutSheetPDF()}
        onExportCutSheetSVG={() => handleExportCutSheetSVG()}
        onExportSheetPDF={handleExportSheetPDF}
        onExportSheetSVG={handleExportSheetSVG}
        onDownloadOfflineHTML={handleDownloadOfflineHTML}
        isDownloadingOffline={isDownloadingOffline}
      />

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Right-side CAD Parameters Sidebar (Start in RTL) */}
        <ControlSidebar
          params={params}
          onParamsChange={setParams}
          selectedSheet={selectedSheet}
          onSelectSheet={setSelectedSheet}
          recommendedSheetId={recommendedSheetId}
          margins={margins}
          onMarginsChange={setMargins}
        />

        {/* Primary CAD & Nesting Viewport */}
        <main className="flex-1 min-w-0 lg:h-[calc(100vh-3.5rem)] flex flex-col overflow-hidden">
          {activeTab === 'sheet' && (
            <SheetImpositionView
              geom={geom}
              nesting={nesting}
              groupMode={groupMode}
              onGroupModeChange={handleGroupModeChange}
              onOpenCutSheetTab={handleOpenCutSheetTab}
            />
          )}

          {activeTab === 'cluster' && (
            <MultiUpClusterView
              geom={geom}
              clusters={clusters}
              margins={margins}
              selectedSize={selectedClusterSize}
              onSelectSize={setSelectedClusterSize}
              onApplyToParentSheet={handleApplyClusterToParentSheet}
              onExportCutSheetPDF={handleExportCutSheetPDF}
              onExportCutSheetSVG={handleExportCutSheetSVG}
              parentSheetSummary={{
                sheetLabel: `${selectedSheet.label} cm`,
                cutSheetCount: selectedClusterParentPreview.cutSheetCount ?? 0,
                totalBoxes: selectedClusterParentPreview.count,
              }}
            />
          )}

          {activeTab === 'dieline' && <DieLineCanvas geom={geom} />}
        </main>
      </div>

      {/* Transient Export Confirmation Toast */}
      {exportNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-5 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg"
        >
          {exportNotice}
        </div>
      )}
    </div>
  );
}
