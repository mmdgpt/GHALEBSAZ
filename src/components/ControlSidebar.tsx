import React, { useEffect, useState } from 'react';
import {
  BoxParams,
  BoxType,
  SheetCategory,
  SheetMargins,
  StandardSheet,
} from '../cad/types';
import {
  BOX_TYPE_META,
  QUICK_PRESETS,
  STANDARD_SHEETS,
} from '../cad/standardSheets';
import { ChevronDown, ChevronUp, RotateCcw, SlidersHorizontal } from 'lucide-react';

interface ControlSidebarProps {
  params: BoxParams;
  onParamsChange: (next: BoxParams) => void;
  selectedSheet: StandardSheet;
  onSelectSheet: (sheet: StandardSheet) => void;
  recommendedSheetId: string;
  margins: SheetMargins;
  onMarginsChange: (next: SheetMargins) => void;
}

const BOX_TYPES: BoxType[] = ['pharma-rte', 'snap-lock', 'auto-lock'];

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  params,
  onParamsChange,
  selectedSheet,
  onSelectSheet,
  recommendedSheetId,
  margins,
  onMarginsChange,
}) => {
  const [sheetCategory, setSheetCategory] = useState<SheetCategory>(
    selectedSheet.category
  );
  const [showAdvancedBox, setShowAdvancedBox] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setSheetCategory(selectedSheet.category);
  }, [selectedSheet.category]);

  const visibleSheets = STANDARD_SHEETS.filter(
    (s) => s.category === sheetCategory
  );

  const handleBoxTypeSelect = (boxType: BoxType) => {
    const def = BOX_TYPE_META[boxType].defaultParams;
    onParamsChange({
      ...params,
      boxType,
      glueFlap: def.glueFlap,
      tuckFlap: def.tuckFlap,
      thickness: def.thickness,
    });
  };

  const updateNumber = (key: keyof BoxParams, value: string) => {
    const num = parseFloat(value);
    if (!Number.isNaN(num)) {
      onParamsChange({ ...params, [key]: num });
    }
  };

  const updateMargin = (key: keyof SheetMargins, value: string) => {
    const num = parseFloat(value);
    if (!Number.isNaN(num)) {
      onMarginsChange({ ...margins, [key]: Math.max(0, num) });
    }
  };

  const handleCategorySwitch = (cat: SheetCategory) => {
    setSheetCategory(cat);
    if (selectedSheet.category !== cat) {
      const firstInCat = STANDARD_SHEETS.find((s) => s.category === cat);
      if (firstInCat) onSelectSheet(firstInCat);
    }
  };

  const resetDefaults = () => {
    const def = BOX_TYPE_META[params.boxType].defaultParams;
    onParamsChange({
      boxType: params.boxType,
      ...def,
    });
    onMarginsChange({
      gripperMm: 14,
      gripperEdge: 'width',
      sideMarginMm: 10,
      knifeGapMm: 4,
      allowMixedRotation: true,
      smartOutwardGlueFlap: true,
    });
  };

  const activeBoxMeta = BOX_TYPE_META[params.boxType];

  return (
    <aside
      aria-label="تنظیمات ابعاد جعبه و سایز مقوا"
      className="w-full lg:w-80 xl:w-[340px] shrink-0 bg-white border-b lg:border-b-0 lg:border-l border-slate-200 lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto"
    >
      {/* Mobile Compact Settings Trigger Bar */}
      <div className="lg:hidden px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-50 border-b border-slate-200">
        <div className="text-xs text-slate-700 truncate">
          <strong className="text-slate-900">{activeBoxMeta.title}</strong>
          <span className="mx-1.5 text-slate-300">·</span>
          <span className="font-mono tabular-nums" dir="ltr">
            {params.length}×{params.width}×{params.height}
          </span>
          <span className="mx-1.5 text-slate-300">·</span>
          <span className="font-mono tabular-nums" dir="ltr">
            {selectedSheet.label}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{mobileOpen ? 'بستن تنظیمات' : 'ابعاد و شیت'}</span>
        </button>
      </div>

      <div className={`${mobileOpen ? 'block' : 'hidden'} lg:block`}>
      {/* Section 1: Box Structural Type */}
      <section className="p-4 border-b border-slate-200">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-slate-900">نوع قالب جعبه</h2>
          <button
            type="button"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            title="بازگردانی ابعاد پیش‌فرض"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>پیش‌فرض</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label="انتخاب نوع قالب جعبه">
          {BOX_TYPES.map((type) => {
            const meta = BOX_TYPE_META[type];
            const active = params.boxType === type;
            return (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleBoxTypeSelect(type)}
                className={`text-right px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50/70 border-blue-600 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-sm font-semibold ${active ? 'text-blue-800' : 'text-slate-900'}`}>
                    {meta.title}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {meta.standardCode}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {meta.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 2: Dimensions (mm) */}
      <section className="p-4 border-b border-slate-200">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-sm font-bold text-slate-900">ابعاد داخلی جعبه</h2>
          <span className="text-xs text-slate-500">واحد: میلی‌متر</span>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="box-length"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              طول (L)
            </label>
            <input
              id="box-length"
              type="number"
              min={20}
              max={400}
              step={1}
              value={params.length}
              onChange={(e) => updateNumber('length', e.target.value)}
              className="w-full px-2.5 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="box-width"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              عرض (W)
            </label>
            <input
              id="box-width"
              type="number"
              min={15}
              max={350}
              step={1}
              value={params.width}
              onChange={(e) => updateNumber('width', e.target.value)}
              className="w-full px-2.5 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="box-height"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              ارتفاع (H)
            </label>
            <input
              id="box-height"
              type="number"
              min={25}
              max={500}
              step={1}
              value={params.height}
              onChange={(e) => updateNumber('height', e.target.value)}
              className="w-full px-2.5 py-2 text-sm font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Quick Industry Presets */}
        <div className="mt-3 pt-3 border-t border-slate-100">
          <div className="text-xs text-slate-500 mb-2">ابعاد آماده پرکاربرد:</div>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onParamsChange({
                    boxType: preset.boxType,
                    length: preset.length,
                    width: preset.width,
                    height: preset.height,
                    glueFlap: preset.glueFlap,
                    tuckFlap: preset.tuckFlap,
                    thickness: preset.thickness,
                  })
                }
                className="text-right px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors truncate cursor-pointer"
                title={`${preset.name} (${preset.length}×${preset.width}×${preset.height} mm)`}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        {/* Collapsible Secondary Flap Parameters */}
        <div className="mt-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setShowAdvancedBox((v) => !v)}
            aria-expanded={showAdvancedBox}
            className="w-full flex items-center justify-between py-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <span>جزئیات فنی لب چسب و زبانه</span>
            {showAdvancedBox ? (
              <ChevronUp className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {showAdvancedBox && (
            <div className="grid grid-cols-3 gap-2.5 mt-2">
              <div>
                <label
                  htmlFor="box-glue"
                  className="block text-[11px] text-slate-600 mb-1"
                >
                  لب چسب
                </label>
                <input
                  id="box-glue"
                  type="number"
                  min={8}
                  max={35}
                  step={1}
                  value={params.glueFlap}
                  onChange={(e) => updateNumber('glueFlap', e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="box-tuck"
                  className="block text-[11px] text-slate-600 mb-1"
                >
                  زبانه درب
                </label>
                <input
                  id="box-tuck"
                  type="number"
                  min={10}
                  max={35}
                  step={1}
                  value={params.tuckFlap}
                  onChange={(e) => updateNumber('tuckFlap', e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="box-thickness"
                  className="block text-[11px] text-slate-600 mb-1"
                >
                  ضخامت مقوا
                </label>
                <input
                  id="box-thickness"
                  type="number"
                  min={0.2}
                  max={1.5}
                  step={0.05}
                  value={params.thickness}
                  onChange={(e) => updateNumber('thickness', e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Section 3: Standard Paperboard Sheet Size (from Reference Chart) */}
      <section className="p-4 border-b border-slate-200">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-sm font-bold text-slate-900">سایز استاندارد مقوا</h2>
          <span className="text-xs text-slate-500">سانتی‌متر</span>
        </div>

        {/* Category Segmented Toggle */}
        <div
          className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-3"
          role="tablist"
          aria-label="نوع مقوا"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sheetCategory === 'duplex'}
            onClick={() => handleCategorySwitch('duplex')}
            className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              sheetCategory === 'duplex'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            پشت طوسی (۱۶ سایز)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sheetCategory === 'indoboard'}
            onClick={() => handleCategorySwitch('indoboard')}
            className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              sheetCategory === 'indoboard'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ایندربرد (۷ سایز)
          </button>
        </div>

        {/* Standard Sizes Selector Grid */}
        <div className="grid grid-cols-2 gap-1.5">
          {visibleSheets.map((sheet) => {
            const isSelected = sheet.id === selectedSheet.id;
            const isBest = sheet.id === recommendedSheetId;
            return (
              <button
                key={sheet.id}
                type="button"
                onClick={() => onSelectSheet(sheet)}
                aria-pressed={isSelected}
                className={`px-2.5 py-2 rounded-md border text-right transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-700 border-blue-700 text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-semibold tabular-nums" dir="ltr">
                    {sheet.label}
                  </span>
                  {isBest && (
                    <span
                      className={`text-[10px] font-medium whitespace-nowrap ${
                        isSelected ? 'text-blue-100' : 'text-emerald-700'
                      }`}
                    >
                      بهترین
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <p className="mt-2.5 text-xs text-slate-500">
          {selectedSheet.categoryLabel} · <span dir="ltr" className="font-mono">{selectedSheet.label} cm</span> · {selectedSheet.grainNote}
        </p>
      </section>

      {/* Section 4: Printing Margins & Knife Gap */}
      <section className="p-4">
        <h2 className="text-sm font-bold text-slate-900 mb-3">
          تنظیمات ماشین چاپ و تیغ
        </h2>
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="margin-gripper"
              className="block text-[11px] text-slate-600 mb-1"
            >
              لب‌گیر (mm)
            </label>
            <input
              id="margin-gripper"
              type="number"
              min={0}
              max={30}
              step={1}
              value={margins.gripperMm}
              onChange={(e) => updateMargin('gripperMm', e.target.value)}
              className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="margin-side"
              className="block text-[11px] text-slate-600 mb-1"
            >
              حاشیه (mm)
            </label>
            <input
              id="margin-side"
              type="number"
              min={0}
              max={30}
              step={1}
              value={margins.sideMarginMm}
              onChange={(e) => updateMargin('sideMarginMm', e.target.value)}
              className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="margin-gap"
              className="block text-[11px] text-slate-600 mb-1"
            >
              فاصله تیغ
            </label>
            <input
              id="margin-gap"
              type="number"
              min={0}
              max={15}
              step={0.5}
              value={margins.knifeGapMm}
              onChange={(e) => updateMargin('knifeGapMm', e.target.value)}
              className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Gripper Edge Placement Selector (Width / Horizontal vs Length / Vertical) */}
        <div className="mt-3">
          <div className="text-[11px] font-medium text-slate-600 mb-1.5">
            محل قرارگیری لب‌گیر روی شیت برش
          </div>
          <div
            className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
            role="radiogroup"
            aria-label="محل قرارگیری لب‌گیر"
          >
            <button
              type="button"
              role="radio"
              data-testid="gripper-edge-width"
              aria-checked={(margins.gripperEdge ?? 'width') === 'width'}
              onClick={() => onMarginsChange({ ...margins, gripperEdge: 'width' })}
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                (margins.gripperEdge ?? 'width') === 'width'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              روی عرض (افقی)
            </button>
            <button
              type="button"
              role="radio"
              data-testid="gripper-edge-length"
              aria-checked={margins.gripperEdge === 'length'}
              onClick={() => onMarginsChange({ ...margins, gripperEdge: 'length' })}
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                margins.gripperEdge === 'length'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              روی طول (عمودی)
            </button>
          </div>
        </div>

        <p className="mt-2 text-[11px] text-slate-500 leading-relaxed">
          لب‌گیر و حاشیه به‌صورت مجزا برای هر شیت بعد از برش (هر گروه) روی شیت اصلی محاسبه می‌شود.
        </p>

        <label className="mt-3 flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={margins.allowMixedRotation}
            onChange={(e) =>
              onMarginsChange({
                ...margins,
                allowMixedRotation: e.target.checked,
              })
            }
            className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
          />
          <span>چینش ترکیبی شیت‌های برش (۰° و ۹۰°) در فضای خالی</span>
        </label>

        <label className="mt-2.5 flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={margins.smartOutwardGlueFlap}
            onChange={(e) =>
              onMarginsChange({
                ...margins,
                smartOutwardGlueFlap: e.target.checked,
              })
            }
            className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
          />
          <span>انتقال هوشمند لب‌چسب به بیرون قالب</span>
        </label>
      </section>
      </div>
    </aside>
  );
};
