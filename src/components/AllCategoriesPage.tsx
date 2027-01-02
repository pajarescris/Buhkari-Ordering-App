import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, LayoutGrid, Search, X } from 'lucide-react';
import {
  filterProductsByCategory,
  filterStoresByCategory,
  filterSubcategoriesByParent,
} from '../lib/marketplaceCategories';
import type {
  MainProductCategory,
  MainSubcategory,
  MarketplaceStore,
  VendorProduct,
} from '../types';
import { getCategoryIconBadgeTheme } from './ShopByCategorySection';

interface AllCategoriesPageProps {
  categories: MainProductCategory[];
  subcategories: MainSubcategory[];
  stores: MarketplaceStore[];
  vendorProducts: VendorProduct[];
  onBack: () => void;
  onSelectCategory: (category: MainProductCategory) => void;
}

export function AllCategoriesPage({
  categories,
  subcategories,
  stores,
  vendorProducts,
  onBack,
  onSelectCategory,
}: AllCategoriesPageProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const activeCategories = useMemo(
    () =>
      [...categories]
        .filter((cat) => cat.isActive)
        .sort(
          (a, b) =>
            (a.displayOrder ?? 0) - (b.displayOrder ?? 0) ||
            a.categoryName.localeCompare(b.categoryName)
        ),
    [categories]
  );

  const visibleCategories = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return activeCategories;
    return activeCategories.filter((cat) => {
      if (cat.categoryName.toLowerCase().includes(term)) return true;
      const childSubs = filterSubcategoriesByParent(subcategories, cat.categoryId, {
        activeOnly: true,
      });
      return childSubs.some((sub) => sub.subcategoryName.toLowerCase().includes(term));
    });
  }, [activeCategories, subcategories, searchQuery]);

  return (
    <div className="space-y-6 pb-8">
      <div className="bg-white rounded-2xl border border-zinc-200/90 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs sm:text-sm font-semibold text-zinc-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-[#991B1B]" />
            <span>Back to Home</span>
          </button>

          <span className="text-xs font-medium text-zinc-500 tabular-nums">
            {activeCategories.length}{' '}
            {activeCategories.length === 1 ? 'Category' : 'Categories'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-red-50 border border-red-100 flex items-center justify-center text-[#991B1B] shadow-2xs shrink-0"
              aria-hidden="true"
            >
              <LayoutGrid className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 truncate">
                All Marketplace Categories
              </h1>
              <p className="text-xs sm:text-sm text-zinc-500">
                Browse food, seafood, groceries, fresh produce, baked goods, and household needs across Bailen
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72 md:w-80 shrink-0">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search categories or food types..."
              aria-label="Search marketplace categories"
              className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear category search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-zinc-400 hover:text-zinc-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {visibleCategories.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-5 py-10 text-center space-y-2.5">
          <LayoutGrid className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm sm:text-base font-semibold text-zinc-900">
            No categories matching &ldquo;{searchQuery}&rdquo;
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:underline"
          >
            Show all {activeCategories.length} categories
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
          {visibleCategories.map((cat) => {
            const storeCount = filterStoresByCategory(stores, cat.categoryId).length;
            const productCount = filterProductsByCategory(
              vendorProducts,
              stores,
              cat.categoryId
            ).length;
            const activeSubCount = filterSubcategoriesByParent(
              subcategories,
              cat.categoryId,
              { activeOnly: true }
            ).length;

            return (
              <button
                key={cat.categoryId}
                type="button"
                onClick={() => onSelectCategory(cat)}
                className="group text-left bg-white rounded-2xl border border-zinc-200/90 shadow-xs hover:shadow-md hover:border-[#991B1B]/45 hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-150 p-3.5 sm:p-4 flex flex-col justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`w-12 h-12 rounded-xl border shadow-2xs flex items-center justify-center text-2xl leading-none transition-transform duration-150 group-hover:scale-105 ${getCategoryIconBadgeTheme(
                      cat.categoryId
                    )}`}
                    aria-hidden="true"
                  >
                    {cat.categoryIcon}
                  </div>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-[#991B1B] transition-colors shrink-0 mt-1" />
                </div>

                <div className="space-y-1 min-w-0">
                  <h2 className="text-sm sm:text-base font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                    {cat.categoryName}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-zinc-500 tabular-nums truncate">
                    {storeCount} {storeCount === 1 ? 'store' : 'stores'} · {productCount}{' '}
                    {productCount === 1 ? 'item' : 'items'}
                    {activeSubCount > 0 ? ` · ${activeSubCount} types` : ''}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
