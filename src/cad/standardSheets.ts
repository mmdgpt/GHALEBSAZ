import { StandardSheet } from './types';

/**
 * Exact standard paperboard sheet sizes (cm) transcribed from the user's
 * attached reference chart ("سایز های استاندارد مقوا"):
 * - پشت طوسی (Duplex / Greyback): 16 standard sizes across both grain columns
 * - ایندربرد (Indoboard / FBB): 7 standard sizes
 */
export const STANDARD_SHEETS: StandardSheet[] = [
  // === پشت طوسی — ستون اول (9 سایز) ===
  {
    id: 'duplex-60x90',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 60,
    heightCm: 90,
    label: '60 × 90',
    grainNote: 'راه مقوا ۹۰ سانتی‌متر',
  },
  {
    id: 'duplex-60x100',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 60,
    heightCm: 100,
    label: '60 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'duplex-65x100',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 65,
    heightCm: 100,
    label: '65 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'duplex-70x80',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 70,
    heightCm: 80,
    label: '70 × 80',
    grainNote: 'راه مقوا ۸۰ سانتی‌متر',
  },
  {
    id: 'duplex-70x90',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 70,
    heightCm: 90,
    label: '70 × 90',
    grainNote: 'راه مقوا ۹۰ سانتی‌متر',
  },
  {
    id: 'duplex-70x100',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 70,
    heightCm: 100,
    label: '70 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'duplex-70x120',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 70,
    heightCm: 120,
    label: '70 × 120',
    grainNote: 'راه مقوا ۱۲۰ سانتی‌متر',
  },
  {
    id: 'duplex-80x100',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 80,
    heightCm: 100,
    label: '80 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'duplex-80x120',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 80,
    heightCm: 120,
    label: '80 × 120',
    grainNote: 'راه مقوا ۱۲۰ سانتی‌متر',
  },

  // === پشت طوسی — ستون دوم (راه معکوس / عرض بزرگ — 7 سایز) ===
  {
    id: 'duplex-90x60',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 90,
    heightCm: 60,
    label: '90 × 60',
    grainNote: 'راه مقوا ۶۰ سانتی‌متر (راه‌کوتاه)',
  },
  {
    id: 'duplex-90x70',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 90,
    heightCm: 70,
    label: '90 × 70',
    grainNote: 'راه مقوا ۷۰ سانتی‌متر (راه‌کوتاه)',
  },
  {
    id: 'duplex-90x100',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 90,
    heightCm: 100,
    label: '90 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'duplex-100x70',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 100,
    heightCm: 70,
    label: '100 × 70',
    grainNote: 'راه مقوا ۷۰ سانتی‌متر (راه‌کوتاه)',
  },
  {
    id: 'duplex-110x80',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 110,
    heightCm: 80,
    label: '110 × 80',
    grainNote: 'راه مقوا ۸۰ سانتی‌متر (راه‌کوتاه)',
  },
  {
    id: 'duplex-120x70',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 120,
    heightCm: 70,
    label: '120 × 70',
    grainNote: 'راه مقوا ۷۰ سانتی‌متر (راه‌کوتاه)',
  },
  {
    id: 'duplex-120x80',
    category: 'duplex',
    categoryLabel: 'پشت طوسی',
    widthCm: 120,
    heightCm: 80,
    label: '120 × 80',
    grainNote: 'راه مقوا ۸۰ سانتی‌متر (راه‌کوتاه)',
  },

  // === ایندربرد (7 سایز) ===
  {
    id: 'indo-60x90',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 60,
    heightCm: 90,
    label: '60 × 90',
    grainNote: 'راه مقوا ۹۰ سانتی‌متر',
  },
  {
    id: 'indo-60x100',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 60,
    heightCm: 100,
    label: '60 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'indo-70x100',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 70,
    heightCm: 100,
    label: '70 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'indo-70x80',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 70,
    heightCm: 80,
    label: '70 × 80',
    grainNote: 'راه مقوا ۸۰ سانتی‌متر',
  },
  {
    id: 'indo-70x90',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 70,
    heightCm: 90,
    label: '70 × 90',
    grainNote: 'راه مقوا ۹۰ سانتی‌متر',
  },
  {
    id: 'indo-80x100',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 80,
    heightCm: 100,
    label: '80 × 100',
    grainNote: 'راه مقوا ۱۰۰ سانتی‌متر',
  },
  {
    id: 'indo-80x110',
    category: 'indoboard',
    categoryLabel: 'ایندربرد',
    widthCm: 80,
    heightCm: 110,
    label: '80 × 110',
    grainNote: 'راه مقوا ۱۱۰ سانتی‌متر',
  },
];

export const BOX_TYPE_META = {
  'pharma-rte': {
    id: 'pharma-rte' as const,
    title: 'دو درب دارویی',
    standardCode: 'ECMA A20.20 (RTE)',
    description: 'درب بالا و پایین معکوس با قفل زبانه — ایده‌آل برای جعبه‌های دارویی، آرایشی و چیدمان درهم‌تنیده ۱۸۰ درجه',
    defaultParams: {
      length: 65,
      width: 42,
      height: 115,
      glueFlap: 14,
      tuckFlap: 16,
      thickness: 0.4,
    },
  },
  'snap-lock': {
    id: 'snap-lock' as const,
    title: 'ته قفلی (۱-۲-۳)',
    standardCode: 'ECMA A21.20',
    description: 'کف قفل‌شونده دستی بدون نیاز به چسب کف — مقاوم برای محصولات نیمه‌سنگین و بطری‌ها',
    defaultParams: {
      length: 75,
      width: 55,
      height: 130,
      glueFlap: 15,
      tuckFlap: 18,
      thickness: 0.45,
    },
  },
  'auto-lock': {
    id: 'auto-lock' as const,
    title: 'لاک باتم (اتوماتیک)',
    standardCode: 'ECMA A60.20',
    description: 'کف چسب‌خور اتوماتیک با خط‌تای ۴۵ درجه — باز شدن سریع در خط بسته‌بندی و تحمل وزن بالا',
    defaultParams: {
      length: 80,
      width: 60,
      height: 125,
      glueFlap: 16,
      tuckFlap: 18,
      thickness: 0.5,
    },
  },
};

export interface BoxPreset {
  id: string;
  name: string;
  boxType: 'pharma-rte' | 'snap-lock' | 'auto-lock';
  length: number;
  width: number;
  height: number;
  glueFlap: number;
  tuckFlap: number;
  thickness: number;
}

export const QUICK_PRESETS: BoxPreset[] = [
  {
    id: 'pharma-syrup',
    name: 'جعبه شربت دارویی',
    boxType: 'pharma-rte',
    length: 55,
    width: 55,
    height: 125,
    glueFlap: 14,
    tuckFlap: 16,
    thickness: 0.4,
  },
  {
    id: 'pharma-tablet',
    name: 'جعبه قرص و کپسول',
    boxType: 'pharma-rte',
    length: 70,
    width: 35,
    height: 105,
    glueFlap: 13,
    tuckFlap: 15,
    thickness: 0.35,
  },
  {
    id: 'cosmetic-serum',
    name: 'سرم آرایشی ته قفلی',
    boxType: 'snap-lock',
    length: 50,
    width: 50,
    height: 135,
    glueFlap: 14,
    tuckFlap: 16,
    thickness: 0.45,
  },
  {
    id: 'supplement-jar',
    name: 'مکمل و بطری لاک باتم',
    boxType: 'auto-lock',
    length: 75,
    width: 75,
    height: 130,
    glueFlap: 16,
    tuckFlap: 18,
    thickness: 0.5,
  },
];
