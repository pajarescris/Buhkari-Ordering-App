import { ChevronRight, LayoutGrid } from 'lucide-react';
import {
  MAIN_CATEGORY_IDS,
  resolveHomepageCategories,
} from '../lib/marketplaceCategories';
import type {
  HomepageCategoryDisplaySettings,
  MainProductCategory,
} from '../types';

interface ShopByCategorySectionProps {
  categories: MainProductCategory[];
  homepageSettings?: HomepageCategoryDisplaySettings;
  loading?: boolean;
  onSelectCategory: (category: MainProductCategory) => void;
  onViewAllCategories?: () => void;
}

export function getCategoryIconBadgeTheme(categoryId: string): string {
  switch (categoryId) {
    case MAIN_CATEGORY_IDS.FOOD_RESTAURANT:
      return 'bg-red-50 border-red-100 text-red-900';
    case MAIN_CATEGORY_IDS.FISH_SEAFOOD:
      return 'bg-sky-50 border-sky-100 text-sky-900';
    case MAIN_CATEGORY_IDS.GROCERY:
      return 'bg-emerald-50 border-emerald-100 text-emerald-900';
    case MAIN_CATEGORY_IDS.MEAT_PRODUCTS:
      return 'bg-amber-50 border-amber-100 text-amber-900';
    case MAIN_CATEGORY_IDS.FRUITS_VEGETABLES:
      return 'bg-lime-50 border-lime-200/80 text-lime-900';
    case MAIN_CATEGORY_IDS.BAKERY:
      return 'bg-orange-50 border-orange-100 text-orange-900';
    case MAIN_CATEGORY_IDS.DRINKS:
      return 'bg-cyan-50 border-cyan-100 text-cyan-900';
    case MAIN_CATEGORY_IDS.SNACKS:
      return 'bg-yellow-50 border-yellow-200/80 text-yellow-900';
    case MAIN_CATEGORY_IDS.CAKES_DESSERTS:
      return 'bg-pink-50 border-pink-100 text-pink-900';
    case MAIN_CATEGORY_IDS.RICE_GRAINS:
      return 'bg-stone-100 border-stone-200 text-stone-900';
    case MAIN_CATEGORY_IDS.FROZEN_PRODUCTS:
      return 'bg-indigo-50 border-indigo-100 text-indigo-900';
    case MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS:
      return 'bg-teal-50 border-teal-100 text-teal-900';
    default:
      return 'bg-zinc-100 border-zinc-200 text-zinc-900';
  }
}

export function ShopByCategorySection({
  categories,
  homepageSettings,
  loading = false,
  onSelectCategory,
  onViewAllCategories,
}: ShopByCategorySectionProps) {
  const { visibleOnHomepage, allActiveOrdered, shouldShowViewAll } =
    resolveHomepageCategories(categories, homepageSettings);

  if (!loading && allActiveOrdered.length === 0) {
    return null;
  }

  const displayCategories =
    visibleOnHomepage.length > 0 ? visibleOnHomepage : allActiveOrdered.slice(0, 8);

  return (
    <section aria-label="Shop by Category" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg sm:text-xl font-bold text-zinc-900 tracking-tight">
          Shop by Category
        </h2>

        {onViewAllCategories && shouldShowViewAll && allActiveOrdered.length > 0 && (
          <button
            type="button"
            onClick={onViewAllCategories}
            className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-white border border-zinc-200 hover:border-[#991B1B]/45 hover:bg-red-50/40 text-xs sm:text-sm font-semibold text-[#991B1B] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span>View All Categories</span>
            <span className="text-[11px] font-bold text-zinc-500 tabular-nums">
              ({allActiveOrdered.length})
            </span>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        )}
      </div>

      {loading && displayCategories.length === 0 ? (
        <div className="grid grid-cols-4 sm:grid-cols-4 lg:grid-cols-8 gap-2 sm:gap-3">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <div
              key={idx}
              className="rounded-2xl bg-white border border-zinc-200/80 p-2.5 sm:p-3 flex flex-col items-center gap-2 animate-pulse"
            >
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-zinc-100" />
              <div className="h-3 w-14 rounded bg-zinc-100" />
            </div>
          ))}
        </div>
      ) : (
        <div
          className={`grid gap-2 sm:gap-3 ${
            displayCategories.length <= 4
              ? 'grid-cols-4'
              : 'grid-cols-4 sm:grid-cols-4 md:grid-cols-4 lg:grid-cols-8'
          }`}
        >
          {displayCategories.map((cat) => (
            <button
              key={cat.categoryId}
              type="button"
              onClick={() => onSelectCategory(cat)}
              aria-label={`Browse ${cat.categoryName}`}
              className="group bg-white rounded-2xl border border-zinc-200/90 shadow-xs hover:shadow-md hover:border-[#991B1B]/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-150 p-2 sm:p-3 flex flex-col items-center text-center gap-1.5 sm:gap-2 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
            >
              <div
                className={`w-10 h-10 sm:w-12 sm:h-12 rounded-xl border shadow-2xs flex items-center justify-center text-[20px] sm:text-[24px] leading-none transition-transform duration-150 group-hover:scale-105 ${getCategoryIconBadgeTheme(
                  cat.categoryId
                )}`}
                aria-hidden="true"
              >
                {cat.categoryIcon}
              </div>
              <span className="text-[11px] sm:text-xs font-semibold text-zinc-800 group-hover:text-[#991B1B] transition-colors leading-tight line-clamp-2">
                {cat.categoryName}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
