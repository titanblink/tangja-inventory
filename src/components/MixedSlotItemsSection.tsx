import React from 'react';
import { X } from 'lucide-react';
import type { ProductInventorySummary } from '../types';
import { formatKRW, formatNumber } from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';

export interface MixedSlotItemDraft {
  productName?: string;
  unitPrice?: string;
  currentQty?: string;
  replenishMorning?: string;
  replenishAfternoon?: string;
  replenishExtra?: string;
  dispenseQty?: string;
  initialQty?: string;
}

export interface MixedSlotResolvedItem {
  itemKey: string;
  reactKey?: string;
  isPersisted: boolean;
  labelIndex: number;
  productNameVal: string;
  cleanName: string;
  autoPrice: number | null;
  unitPriceStr: string;
  unitPriceNum: number;
  defaultStartingStock: number;
  morningAuditStr: string;
  isMorningAuditEntered: boolean;
  morningAuditNum: number | null;
  replenishMorningStr: string;
  replenishAfternoonStr: string;
  replenishExtraStr: string;
  dispenseStr: string;
  initialStr: string;
  repNum: number;
  dispNum: number;
  initNum: number;
  slotStock: number;
  expectedRemaining: number;
  matchedInv?: ProductInventorySummary;
  warehouseInsufficient: boolean;
  projectedWarehouseQty: number;
  dispenseExceeded: boolean;
  replenishAmount: number;
  dispenseAmount: number;
  initialAmount: number;
  savedInitialQty: number;
  hasSavedAudit?: boolean;
  isPendingSync: boolean;
  errorMsg?: string;
}

interface MixedSlotItemsSectionProps {
  machineId: number;
  slotIndex: number;
  variant: 'compact' | 'full';
  isSettlementTab: boolean;
  isFieldMode: boolean;
  items: MixedSlotResolvedItem[];
  knownProducts: string[];
  onChangeDraft: (
    itemKey: string,
    patch: Partial<MixedSlotItemDraft>,
    options?: { skipDebounce?: boolean; immediate?: boolean }
  ) => void;
  onChangeProductName: (itemKey: string, nextName: string) => void;
  onFlush: (itemKey: string) => void;
  onFocusField?: (itemKey: string) => void;
  onBlurField?: (itemKey: string) => void;
  onMorningAuditChange?: (item: MixedSlotResolvedItem, raw: string) => void;
  onRemove: (item: MixedSlotResolvedItem) => void;
}

export const MixedSlotItemsSection: React.FC<MixedSlotItemsSectionProps> = ({
  variant,
  isSettlementTab,
  isFieldMode,
  items,
  knownProducts,
  onChangeDraft,
  onChangeProductName,
  onFlush,
  onFocusField,
  onBlurField,
  onMorningAuditChange,
  onRemove,
  slotIndex,
}) => {
  if (items.length === 0) return null;

  const isCompact = variant === 'compact';

  return (
    <div className="space-y-2 pt-2 border-t border-dashed border-violet-200">
      {items.map((item) => {
        const stableKey = item.reactKey || item.itemKey;
        const safeId = stableKey.replace(/[^a-zA-Z0-9_-]/g, '_');
        const idPrefix = `mix-${safeId}`;
        const hasNegativeWarehouse =
          item.warehouseInsufficient ||
          (item.matchedInv !== undefined && item.matchedInv.warehouseQty < 0);

        return (
          <div
            key={stableKey}
            className={`rounded-xl border border-violet-200/90 bg-violet-50/40 ${
              isCompact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
            }`}
          >
            {/* Header: 품목 N + 예상 수량 + 제거 버튼 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-600 text-white shrink-0 whitespace-nowrap">
                  품목 {item.labelIndex}
                </span>
                <span
                  className={`text-[11px] font-bold truncate ${
                    item.cleanName ? 'text-slate-800' : 'text-slate-400'
                  }`}
                >
                  {item.cleanName || '혼합 제품 선택'}
                </span>
                {item.isPendingSync && (
                  <span className="text-[10px] font-medium text-amber-700 whitespace-nowrap shrink-0">
                    저장 중
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] font-mono-num font-bold text-violet-800 whitespace-nowrap">
                  {formatNumber(item.expectedRemaining)}개
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(item)}
                  aria-label={`${slotIndex}번 칸 품목 ${item.labelIndex} 제거`}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3 h-3" />
                  <span>제거</span>
                </button>
              </div>
            </div>

            {/* 제품명 입력 (자동완성) */}
            <div className="min-w-0">
              <ImeTextInput
                value={item.productNameVal}
                onChangeValue={(val) => onChangeProductName(item.itemKey, val)}
                onSelectSuggestion={(val) => onChangeProductName(item.itemKey, val)}
                onBlurCommit={() => onFlush(item.itemKey)}
                suggestions={knownProducts}
                placeholder={`품목 ${item.labelIndex} 제품명 입력`}
                ariaLabel={`${slotIndex}번 칸 품목 ${item.labelIndex} 제품명`}
                className={`w-full bg-white border border-violet-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600 ${
                  isCompact ? 'px-2 py-1.5 text-xs' : 'px-2.5 py-1.5 text-sm'
                }`}
              />
            </div>

            {isSettlementTab ? (
              <div className="space-y-1.5">
                {/* 전일 잔여 | 보관재고 | 아침 실사 */}
                <div className="px-2 py-1.5 rounded-lg bg-white border border-slate-200/80 space-y-1 text-[11px] font-mono-num">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-600 font-sans">
                      전일 잔여{' '}
                      <strong className="font-mono-num text-slate-900">
                        {formatNumber(item.defaultStartingStock)}개
                      </strong>
                    </span>
                    <div className="text-right shrink-0">
                      <span className="text-slate-500 font-sans mr-1">보관재고</span>
                      <strong
                        className={
                          item.matchedInv && item.matchedInv.warehouseQty <= 0
                            ? 'text-rose-600'
                            : 'text-slate-800'
                        }
                      >
                        {item.matchedInv
                          ? `${formatNumber(item.matchedInv.warehouseQty)}개`
                          : '-'}
                      </strong>
                    </div>
                  </div>
                  <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-2">
                    <label
                      htmlFor={`${idPrefix}-audit`}
                      className="text-slate-700 font-sans font-semibold whitespace-nowrap cursor-pointer"
                    >
                      아침 실사
                    </label>
                    <div className="inline-flex items-center gap-1 shrink-0">
                      <input
                        id={`${idPrefix}-audit`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={item.morningAuditStr}
                        placeholder="미입력"
                        onFocus={(e) => {
                          onFocusField?.(item.itemKey);
                          e.target.select();
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (onMorningAuditChange) {
                            onMorningAuditChange(item, raw);
                            return;
                          }
                          if (raw.trim() === '') {
                            onChangeDraft(
                              item.itemKey,
                              { currentQty: '' },
                              { skipDebounce: true }
                            );
                            return;
                          }
                          const parsed = Number(raw);
                          if (!Number.isFinite(parsed)) return;
                          const counted = Math.max(0, Math.round(parsed));
                          const nextDisp = Math.max(0, item.defaultStartingStock - counted);
                          onChangeDraft(item.itemKey, {
                            currentQty: raw,
                            dispenseQty: String(nextDisp),
                          });
                        }}
                        onBlur={() => {
                          if (onBlurField) {
                            onBlurField(item.itemKey);
                          } else {
                            onFlush(item.itemKey);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        className={`px-1.5 py-0.5 text-center text-xs font-bold rounded focus:outline-none focus:ring-2 focus:ring-violet-600 focus:bg-white placeholder:font-normal placeholder:text-slate-400 ${
                          isCompact ? 'w-14' : 'w-16'
                        } ${
                          item.isMorningAuditEntered
                            ? 'text-blue-700 bg-blue-50/60 border border-blue-300'
                            : 'text-slate-700 bg-slate-50 border border-dashed border-slate-300'
                        }`}
                      />
                      <span className="text-slate-600">개</span>
                    </div>
                  </div>
                </div>

                {/* 배출수량 */}
                <div className="bg-rose-50/40 border border-rose-200/70 rounded-lg px-2 py-1.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`${idPrefix}-dispense`}
                      className="text-[11px] font-semibold text-rose-900 whitespace-nowrap"
                    >
                      배출수량
                    </label>
                    <div className="inline-flex items-center gap-1">
                      <input
                        id={`${idPrefix}-dispense`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={item.dispenseStr}
                        placeholder="0"
                        onFocus={(e) => {
                          onFocusField?.(item.itemKey);
                          e.target.select();
                        }}
                        onChange={(e) => {
                          const raw = e.target.value;
                          onChangeDraft(
                            item.itemKey,
                            { dispenseQty: raw },
                            { skipDebounce: raw === '' }
                          );
                        }}
                        onBlur={() => {
                          if (onBlurField) onBlurField(item.itemKey);
                          else onFlush(item.itemKey);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-14 px-1.5 py-0.5 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                      />
                      <span className="text-[11px] text-slate-600">개</span>
                    </div>
                  </div>
                  {!isFieldMode && (
                    <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                      <span>실단가 {formatKRW(item.unitPriceNum)}</span>
                      <strong className="text-rose-800">
                        {formatKRW(item.dispenseAmount)}
                      </strong>
                    </div>
                  )}
                </div>

                {/* 보충수량 3칸 (오전 / 오후 / 추가) */}
                <div className="bg-amber-50/40 border border-amber-200/70 rounded-lg px-2 py-1.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-amber-900">보충수량</span>
                    <span className="font-mono-num font-bold text-amber-800">
                      총 {formatNumber(item.repNum)}개
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        {
                          field: 'replenishMorning' as const,
                          label: '오전',
                          value: item.replenishMorningStr,
                        },
                        {
                          field: 'replenishAfternoon' as const,
                          label: '오후',
                          value: item.replenishAfternoonStr,
                        },
                        {
                          field: 'replenishExtra' as const,
                          label: '추가',
                          value: item.replenishExtraStr,
                        },
                      ]
                    ).map((box) => (
                      <div key={box.field} className="min-w-0">
                        <label
                          htmlFor={`${idPrefix}-${box.field}`}
                          className="block text-[10px] font-medium text-amber-900/80 text-center mb-0.5"
                        >
                          {box.label}
                        </label>
                        <input
                          id={`${idPrefix}-${box.field}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={box.value}
                          placeholder="0"
                          onFocus={(e) => {
                            onFocusField?.(item.itemKey);
                            e.target.select();
                          }}
                          onChange={(e) => {
                            onChangeDraft(item.itemKey, {
                              [box.field]: e.target.value,
                            });
                          }}
                          onBlur={() => {
                            if (onBlurField) onBlurField(item.itemKey);
                            else onFlush(item.itemKey);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full px-1 py-1 text-center text-xs font-mono-num font-semibold text-slate-900 bg-white border border-amber-200/90 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 placeholder:text-slate-300"
                        />
                      </div>
                    ))}
                  </div>
                  {!isFieldMode && (
                    <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                      <span>실단가 {formatKRW(item.unitPriceNum)}</span>
                      <strong className="text-amber-800">
                        {formatKRW(item.replenishAmount)}
                      </strong>
                    </div>
                  )}
                </div>

                {/* 반영 후 수량 */}
                <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white border border-violet-200/80 text-[11px] font-mono-num">
                  <span className="text-slate-600 font-sans font-medium">
                    반영 후 수량
                  </span>
                  <strong
                    className={
                      item.expectedRemaining < 0 ? 'text-rose-600' : 'text-violet-700'
                    }
                  >
                    {formatNumber(item.expectedRemaining)}개
                  </strong>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="grid grid-cols-3 gap-1.5 items-end bg-blue-50/40 border border-blue-200/70 rounded-lg px-2 py-1.5">
                  <div className="min-w-0">
                    <label className="block text-[10px] font-medium text-blue-800 mb-0.5 truncate">
                      초기 수량
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={item.initialStr}
                      placeholder="0"
                      onFocus={(e) => {
                        onFocusField?.(item.itemKey);
                        e.target.select();
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onChangeDraft(
                          item.itemKey,
                          { initialQty: raw },
                          {
                            skipDebounce:
                              raw === '' || (raw === '0' && item.savedInitialQty === 0),
                            immediate: raw === '0' && item.savedInitialQty > 0,
                          }
                        );
                      }}
                      onBlur={() => {
                        if (onBlurField) onBlurField(item.itemKey);
                        else onFlush(item.itemKey);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-full px-1.5 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5 truncate">
                      실단가{item.autoPrice !== null ? '(자동)' : ''}
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={100}
                      value={item.unitPriceStr}
                      placeholder={String(item.unitPriceNum || 0)}
                      onFocus={(e) => {
                        onFocusField?.(item.itemKey);
                        e.target.select();
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onChangeDraft(
                          item.itemKey,
                          { unitPrice: raw },
                          { skipDebounce: raw === '' }
                        );
                      }}
                      onBlur={() => {
                        if (onBlurField) onBlurField(item.itemKey);
                        else onFlush(item.itemKey);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-full px-1.5 py-1 text-right text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div className="min-w-0 text-right">
                    <span className="block text-[10px] font-medium text-slate-500 mb-0.5 truncate">
                      초기 합계
                    </span>
                    <div className="py-1 text-xs font-bold font-mono-num text-blue-700 truncate">
                      {formatKRW(item.initialAmount)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white border border-violet-200/80 text-[11px] font-mono-num">
                  <span className="text-slate-600 font-sans font-medium">
                    반영 후 수량
                  </span>
                  <strong className="text-violet-700">
                    {formatNumber(item.expectedRemaining)}개
                  </strong>
                </div>
              </div>
            )}

            {(item.errorMsg || item.dispenseExceeded) && (
              <p className="text-[11px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                {item.errorMsg || '배출수량이 전일 잔여와 보충수량 합계를 초과했습니다.'}
              </p>
            )}
            {hasNegativeWarehouse && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                창고 재고 부족 ({formatNumber(item.projectedWarehouseQty)}개) · 사입/재고관리에서 보정 필요
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
