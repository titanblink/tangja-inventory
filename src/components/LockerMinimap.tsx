import React from 'react';
import { SUPPLY_TIME_SLOT_LABELS, type SupplyTimeSlot } from '../utils/calculations';

export type LockerZoneFilter = 'all' | 'left' | 'center' | 'right';

export interface LockerTimeSlotCount {
  dispense: number;
  supply: number;
}

export interface LockerMinimapSlotItem {
  slotIndex: number;
  productName: string;
  slotAlias?: string;
  qty: number;
  isSettledToday: boolean;
  isSettledInTimeSlot?: boolean;
}

interface LockerMinimapProps {
  slots: LockerMinimapSlotItem[];
  selectedSlotIndex: number;
  zoneFilter?: LockerZoneFilter;
  onZoneFilterChange?: (zone: LockerZoneFilter) => void;
  timeSlot?: SupplyTimeSlot;
  onTimeSlotChange?: (slot: SupplyTimeSlot) => void;
  timeSlotCounts?: Record<SupplyTimeSlot, LockerTimeSlotCount>;
  onSelectSlot: (slotIndex: number) => void;
}

const LEFT_ROWS: number[][] = [
  [3, 4, 5, 6],
  [7, 8, 9, 10],
  [11, 12, 13, 14],
  [15, 16, 17, 18],
  [19, 20, 21, 22],
  [23, 24, 25, 26],
  [27, 28, 29, 30],
];

const CENTER_TOP_SLOTS: number[] = [1, 2];
const RIGHT_INNER_SLOTS: number[] = [31, 32, 33, 34, 35, 36, 37];
const RIGHT_OUTER_SLOTS: number[] = [38, 39, 40];

const ZONE_TABS: Array<{ id: LockerZoneFilter; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'left', label: '좌측 3~30' },
  { id: 'center', label: '중앙 1~2' },
  { id: 'right', label: '우측 31~40' },
];

const TIME_SLOT_ORDER: SupplyTimeSlot[] = ['morning', 'afternoon', 'extra'];

const MiniDualCraneIllustration: React.FC<{ expanded?: boolean }> = ({ expanded = false }) => {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none flex flex-col justify-between rounded-xl border border-pink-300/80 bg-gradient-to-b from-pink-200/85 via-rose-100/90 to-pink-200/90 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] ${
        expanded ? 'min-h-[220px] p-3' : 'h-full min-h-[240px]'
      }`}
    >
      {/* Top canopy / marquee */}
      <div className="rounded-lg bg-gradient-to-r from-pink-400 via-rose-300 to-pink-400 px-2 py-1 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]">
        <span
          className={`font-bold tracking-widest text-white drop-shadow-[0_1px_1px_rgba(190,24,93,0.35)] ${
            expanded ? 'text-sm' : 'text-[10px]'
          }`}
        >
          mini
        </span>
      </div>

      {/* Glass display window with dual claws */}
      <div className="relative flex-1 my-1.5 rounded-lg border border-pink-300/80 bg-gradient-to-b from-white/95 via-pink-50/80 to-rose-100/70 overflow-hidden shadow-[inset_0_2px_6px_rgba(244,114,182,0.16)]">
        <svg
          viewBox="0 0 120 150"
          className="w-full h-full"
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Subtle glass reflection streaks */}
          <path d="M12 0 L34 0 L0 68 L0 36 Z" fill="#ffffff" opacity="0.55" />
          <path d="M52 0 L62 0 L12 108 L4 108 Z" fill="#ffffff" opacity="0.32" />

          {/* Overhead rail */}
          <rect x="6" y="10" width="108" height="4" rx="2" fill="#f9a8d4" />
          <line x1="6" y1="11.5" x2="114" y2="11.5" stroke="#fdf2f8" strokeWidth="1" />

          {/* Center glass divider */}
          <line x1="60" y1="14" x2="60" y2="148" stroke="#fbcfe8" strokeWidth="1.5" strokeDasharray="3 3" />

          {/* Left mini claw gantry */}
          <rect x="24" y="8" width="14" height="8" rx="2.5" fill="#ec4899" opacity="0.72" />
          <line x1="31" y1="16" x2="31" y2="54" stroke="#f472b6" strokeWidth="1.8" />
          <circle cx="31" cy="56" r="4" fill="#fff1f2" stroke="#ec4899" strokeWidth="1.5" />
          <path d="M28 59 C21 66, 20 75, 26 81" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
          <path d="M34 59 C41 66, 42 75, 36 81" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
          <path d="M31 60 L31 73" fill="none" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />

          {/* Right mini claw gantry */}
          <rect x="82" y="8" width="14" height="8" rx="2.5" fill="#ec4899" opacity="0.72" />
          <line x1="89" y1="16" x2="89" y2="44" stroke="#f472b6" strokeWidth="1.8" />
          <circle cx="89" cy="46" r="4" fill="#fff1f2" stroke="#ec4899" strokeWidth="1.5" />
          <path d="M86 49 C79 56, 78 65, 84 71" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
          <path d="M92 49 C99 56, 100 65, 94 71" fill="none" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
          <path d="M89 50 L89 63" fill="none" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />

          {/* Interior floor shelf */}
          <rect x="0" y="132" width="120" height="18" fill="#fce7f3" />
          <line x1="0" y1="132" x2="120" y2="132" stroke="#f9a8d4" strokeWidth="1.5" />

          {/* Dual prize drop openings inside glass */}
          <rect x="10" y="114" width="22" height="18" rx="3" fill="#fbcfe8" stroke="#f472b6" strokeWidth="1.2" opacity="0.75" />
          <rect x="88" y="114" width="22" height="18" rx="3" fill="#fbcfe8" stroke="#f472b6" strokeWidth="1.2" opacity="0.75" />
        </svg>
      </div>

      {/* Control deck: dual joysticks & buttons */}
      <div className="rounded-lg border border-pink-300/80 bg-gradient-to-b from-pink-100 to-pink-200/90 px-2 py-1.5 space-y-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
        <div className="grid grid-cols-2 gap-1.5 items-center">
          {/* Left player controls */}
          <div className="flex items-center justify-center gap-1.5">
            <div className="flex flex-col items-center">
              <div className="w-2.5 h-2.5 rounded-full bg-rose-400 border border-rose-500/60 shadow-xs" />
              <div className="w-1 h-2 bg-slate-400/80 rounded-b" />
            </div>
            <div className="w-2.5 h-2 rounded-full bg-sky-300 border border-sky-400/70 mt-1" />
          </div>
          {/* Right player controls */}
          <div className="flex items-center justify-center gap-1.5">
            <div className="flex flex-col items-center">
              <div className="w-2.5 h-2.5 rounded-full bg-rose-400 border border-rose-500/60 shadow-xs" />
              <div className="w-1 h-2 bg-slate-400/80 rounded-b" />
            </div>
            <div className="w-2.5 h-2 rounded-full bg-amber-300 border border-amber-400/70 mt-1" />
          </div>
        </div>

        {/* Lower coin slots & pickup flaps */}
        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <div className="h-7 rounded-md bg-white/70 border border-pink-300/80 flex items-center justify-center shadow-[inset_0_2px_3px_rgba(190,24,93,0.08)]">
            <div className="w-6 h-1 rounded-full bg-pink-300/80" />
          </div>
          <div className="h-7 rounded-md bg-white/70 border border-pink-300/80 flex items-center justify-center shadow-[inset_0_2px_3px_rgba(190,24,93,0.08)]">
            <div className="w-6 h-1 rounded-full bg-pink-300/80" />
          </div>
        </div>
      </div>
    </div>
  );
};

interface SlotCellProps {
  item: LockerMinimapSlotItem;
  isSelected: boolean;
  onSelect: (slotIndex: number) => void;
  sizeClass?: string;
  compact?: boolean;
}

const LockerSlotCell: React.FC<SlotCellProps> = ({
  item,
  isSelected,
  onSelect,
  sizeClass = '',
  compact = false,
}) => {
  const hasStock = item.qty > 0;
  const cleanName = item.productName.trim();
  const cleanAlias = (item.slotAlias || '').trim();
  const displayLabel = cleanAlias || cleanName;
  const hasDistinctAlias = Boolean(cleanAlias && cleanName && cleanAlias !== cleanName);

  const surfaceClass = isSelected
    ? 'bg-sky-50 border-2 border-blue-600 shadow-[0_0_0_2px_rgba(37,99,235,0.16)] z-10'
    : hasStock
      ? 'bg-gradient-to-b from-white via-white to-pink-50/80 border border-pink-200/95 hover:border-pink-400 hover:to-pink-100/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]'
      : 'bg-gradient-to-b from-pink-50/45 to-slate-100/70 border border-dashed border-pink-300/90 hover:border-pink-400 hover:bg-rose-50/70';

  const statusText = hasStock ? '제품 있음' : '비어 있음';
  const nameSummary = hasDistinctAlias
    ? `${cleanAlias} (원본: ${cleanName})`
    : displayLabel;
  const ariaLabel = `${item.slotIndex}번 칸 ${nameSummary ? nameSummary + ', ' : ''}${item.qty}개, ${statusText}${item.isSettledToday ? ', 정산 완료' : ''}`;
  const titleText = `${item.slotIndex}번${
    hasDistinctAlias
      ? ` · ${cleanAlias} (${cleanName})`
      : displayLabel
        ? ` · ${displayLabel}`
        : ''
  } (${item.qty}개)`;

  return (
    <button
      type="button"
      onClick={() => onSelect(item.slotIndex)}
      aria-pressed={isSelected}
      aria-label={ariaLabel}
      title={titleText}
      className={`relative flex flex-col justify-between text-left rounded-lg transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 overflow-hidden min-w-0 ${surfaceClass} ${
        compact ? 'p-1' : 'p-1.5 sm:p-2'
      } ${sizeClass}`}
    >
      {/* Top row: bold slot number + optional settled indicator dot */}
      <div className="flex items-start justify-between gap-1 w-full">
        <span
          className={`font-bold font-mono-num leading-none ${
            compact ? 'text-[10px]' : 'text-xs'
          } ${
            isSelected
              ? 'text-blue-700'
              : hasStock
                ? 'text-slate-800'
                : 'text-slate-500'
          }`}
        >
          {item.slotIndex}
        </span>
        {(item.isSettledInTimeSlot ?? item.isSettledToday) ? (
          <span
            aria-label="선택 시간대 완료"
            className="w-2 h-2 rounded-full bg-emerald-500 ring-1 ring-white shrink-0"
          />
        ) : item.isSettledToday && item.isSettledInTimeSlot === false ? (
          <span
            aria-label="다른 시간대 작업됨"
            className="w-1.5 h-1.5 rounded-full bg-emerald-300/80 ring-1 ring-white shrink-0"
          />
        ) : null}
      </div>

      {/* Center: slot alias (preferred) or product name */}
      <div className="w-full my-0.5 min-h-[14px] flex flex-col justify-center">
        {displayLabel && (
          <span
            className={`w-full leading-[1.15] break-all line-clamp-2 ${
              compact ? 'text-[9px]' : 'text-[11px]'
            } ${
              isSelected
                ? 'text-blue-900 font-medium'
                : hasStock
                  ? 'text-slate-700 font-medium'
                  : 'text-slate-400'
            }`}
          >
            {displayLabel}
          </span>
        )}
        {!compact && hasDistinctAlias && (
          <span className="w-full text-[9px] leading-tight text-slate-400 truncate mt-0.5">
            ({cleanName})
          </span>
        )}
      </div>

      {/* Bottom-right: quantity badge */}
      <div className="flex justify-end w-full">
        <span
          className={`font-mono-num font-bold leading-none rounded px-1 py-0.5 ${
            compact ? 'text-[9px]' : 'text-[10px] px-1.5'
          } ${
            isSelected
              ? 'bg-blue-600 text-white'
              : hasStock
                ? 'bg-pink-100/90 text-pink-800'
                : 'bg-slate-200/80 text-slate-500'
          }`}
        >
          {item.qty}개
        </span>
      </div>
    </button>
  );
};

export const LockerMinimap: React.FC<LockerMinimapProps> = ({
  slots,
  selectedSlotIndex,
  zoneFilter = 'all',
  onZoneFilterChange,
  timeSlot,
  onTimeSlotChange,
  timeSlotCounts,
  onSelectSlot,
}) => {
  const isTimeSlotMode = Boolean(timeSlot && onTimeSlotChange);
  const effectiveZone: LockerZoneFilter = isTimeSlotMode ? 'all' : zoneFilter;

  const slotMap = new Map<number, LockerMinimapSlotItem>();
  for (const s of slots) {
    slotMap.set(s.slotIndex, s);
  }

  const getItem = (slotIndex: number): LockerMinimapSlotItem =>
    slotMap.get(slotIndex) ?? {
      slotIndex,
      productName: '',
      qty: 0,
      isSettledToday: false,
    };

  const allForty = Array.from({ length: 40 }, (_, i) => getItem(i + 1));
  const filledCount = allForty.filter((s) => s.qty > 0).length;
  const emptyCount = 40 - filledCount;
  const settledCount = allForty.filter((s) =>
    isTimeSlotMode ? Boolean(s.isSettledInTimeSlot) : s.isSettledToday
  ).length;

  const formatTimeSlotSummary = (slotKey: SupplyTimeSlot): string => {
    const c = timeSlotCounts?.[slotKey];
    if (!c || (c.dispense === 0 && c.supply === 0)) return '';
    const parts: string[] = [];
    if (c.dispense > 0) parts.push(`배출 ${c.dispense}`);
    if (c.supply > 0) parts.push(`보충 ${c.supply}`);
    return parts.join(' · ');
  };

  return (
    <div className="space-y-2.5">
      {/* Status legend chips */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-pink-200 text-slate-700 font-medium whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-pink-50 border border-pink-300" />
          <span>제품 있음(1개)</span>
          <strong className="font-mono-num text-pink-700">{filledCount}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-50 border border-dashed border-pink-300 text-slate-600 font-medium whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-slate-100 border border-dashed border-pink-300" />
          <span>비어 있음(0개)</span>
          <strong className="font-mono-num text-slate-700">{emptyCount}</strong>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sky-50 border border-blue-500 text-blue-800 font-medium whitespace-nowrap">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-sky-100 border-2 border-blue-600" />
          <span>선택됨</span>
        </span>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium whitespace-nowrap">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span>
            {isTimeSlotMode && timeSlot
              ? `${SUPPLY_TIME_SLOT_LABELS[timeSlot]} 완료`
              : '정산 완료'}
          </span>
          <strong className="font-mono-num text-emerald-700">{settledCount}</strong>
        </span>
      </div>

      {/* Time-Slot Tabs (DailyDetailView) OR Zone Filter Tabs (MachinesView) */}
      {isTimeSlotMode && timeSlot && onTimeSlotChange ? (
        <div
          className="grid grid-cols-3 gap-1 p-1 bg-pink-50/90 border border-pink-200/80 rounded-xl"
          role="tablist"
          aria-label="관물대 작업 시간대 선택"
        >
          {TIME_SLOT_ORDER.map((slotKey) => {
            const active = timeSlot === slotKey;
            const summaryText = formatTimeSlotSummary(slotKey);
            const activeBg =
              slotKey === 'morning'
                ? 'bg-pink-500 text-white shadow-xs'
                : slotKey === 'afternoon'
                  ? 'bg-rose-500 text-white shadow-xs'
                  : 'bg-slate-800 text-white shadow-xs';
            return (
              <button
                key={slotKey}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTimeSlotChange(slotKey)}
                className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-2 px-1.5 rounded-lg transition-colors cursor-pointer min-w-0 ${
                  active
                    ? activeBg
                    : 'text-pink-900/85 hover:bg-white/80 hover:text-pink-950'
                }`}
              >
                <span className="text-xs sm:text-[13px] font-bold whitespace-nowrap">
                  {SUPPLY_TIME_SLOT_LABELS[slotKey]}
                </span>
                {summaryText && (
                  <span
                    className={`text-[10px] font-mono-num font-medium truncate max-w-full ${
                      active ? 'text-white/90' : 'text-pink-700/80'
                    }`}
                  >
                    ({summaryText})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        onZoneFilterChange && (
          <div
            className="grid grid-cols-4 gap-1 p-1 bg-pink-50/90 border border-pink-200/80 rounded-lg"
            role="tablist"
            aria-label="관물대 구역 필터"
          >
            {ZONE_TABS.map((tab) => {
              const active = zoneFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onZoneFilterChange(tab.id)}
                  className={`py-1.5 px-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                    active
                      ? 'bg-pink-500 text-white shadow-xs'
                      : 'text-pink-900/80 hover:bg-white/80 hover:text-pink-950'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )
      )}

      {/* Pastel-pink Cabinet Housing */}
      <div className="rounded-2xl border-2 border-pink-200/95 bg-gradient-to-b from-pink-100/95 via-rose-50/90 to-pink-100/95 p-2 sm:p-2.5 shadow-[inset_0_2px_0_rgba(255,255,255,0.9),0_4px_14px_rgba(244,114,182,0.14)]">
        {/* Cabinet header trim */}
        <div className="flex items-center justify-between px-1.5 pb-1.5 text-[10px] font-semibold text-pink-700/85">
          <span>
            40칸 관물대 배치도
            {isTimeSlotMode && timeSlot ? ` · ${SUPPLY_TIME_SLOT_LABELS[timeSlot]}` : ''}
          </span>
          <span className="font-mono-num">선택: {selectedSlotIndex}번 칸</span>
        </div>

        {effectiveZone === 'all' && (
          <div className="overflow-x-auto clean-scroll pb-0.5">
            <div className="grid grid-cols-[minmax(0,4fr)_minmax(0,2.1fr)_minmax(0,1fr)_minmax(0,1.2fr)] gap-1.5 min-w-[430px] items-stretch">
              {/* Zone 1: Left 4 cols x 7 rows (3~30) */}
              <div className="grid grid-rows-7 gap-1">
                {LEFT_ROWS.map((rowNums, rIdx) => (
                  <div key={rIdx} className="grid grid-cols-4 gap-1">
                    {rowNums.map((slotNum) => (
                      <LockerSlotCell
                        key={slotNum}
                        item={getItem(slotNum)}
                        isSelected={selectedSlotIndex === slotNum}
                        onSelect={onSelectSlot}
                        compact
                        sizeClass="min-h-[50px]"
                      />
                    ))}
                  </div>
                ))}
              </div>

              {/* Zone 2: Center top (1, 2) + Mini Dual Crane (rows 2~7 height) */}
              <div className="grid grid-rows-7 gap-1">
                <div className="grid grid-cols-2 gap-1 row-span-1">
                  {CENTER_TOP_SLOTS.map((slotNum) => (
                    <LockerSlotCell
                      key={slotNum}
                      item={getItem(slotNum)}
                      isSelected={selectedSlotIndex === slotNum}
                      onSelect={onSelectSlot}
                      compact
                      sizeClass="min-h-[50px]"
                    />
                  ))}
                </div>
                <div className="row-span-6 min-h-0">
                  <MiniDualCraneIllustration />
                </div>
              </div>

              {/* Zone 3: Right inner 1 col x 7 rows (31~37) */}
              <div className="grid grid-rows-7 gap-1">
                {RIGHT_INNER_SLOTS.map((slotNum) => (
                  <LockerSlotCell
                    key={slotNum}
                    item={getItem(slotNum)}
                    isSelected={selectedSlotIndex === slotNum}
                    onSelect={onSelectSlot}
                    compact
                    sizeClass="min-h-[50px]"
                  />
                ))}
              </div>

              {/* Zone 4: Right outer 1 col x 3 tall rows (38, 39, 40) */}
              <div className="grid grid-rows-3 gap-1">
                {RIGHT_OUTER_SLOTS.map((slotNum) => (
                  <LockerSlotCell
                    key={slotNum}
                    item={getItem(slotNum)}
                    isSelected={selectedSlotIndex === slotNum}
                    onSelect={onSelectSlot}
                    compact
                    sizeClass="min-h-[118px]"
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {effectiveZone === 'left' && (
          <div className="grid grid-rows-7 gap-1.5">
            {LEFT_ROWS.map((rowNums, rIdx) => (
              <div key={rIdx} className="grid grid-cols-4 gap-1.5">
                {rowNums.map((slotNum) => (
                  <LockerSlotCell
                    key={slotNum}
                    item={getItem(slotNum)}
                    isSelected={selectedSlotIndex === slotNum}
                    onSelect={onSelectSlot}
                    sizeClass="min-h-[68px]"
                  />
                ))}
              </div>
            ))}
          </div>
        )}

        {effectiveZone === 'center' && (
          <div className="space-y-2 max-w-sm mx-auto">
            <div className="grid grid-cols-2 gap-2">
              {CENTER_TOP_SLOTS.map((slotNum) => (
                <LockerSlotCell
                  key={slotNum}
                  item={getItem(slotNum)}
                  isSelected={selectedSlotIndex === slotNum}
                  onSelect={onSelectSlot}
                  sizeClass="min-h-[88px]"
                />
              ))}
            </div>
            <MiniDualCraneIllustration expanded />
          </div>
        )}

        {effectiveZone === 'right' && (
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-2 items-stretch">
            <div className="grid grid-rows-7 gap-1.5">
              {RIGHT_INNER_SLOTS.map((slotNum) => (
                <LockerSlotCell
                  key={slotNum}
                  item={getItem(slotNum)}
                  isSelected={selectedSlotIndex === slotNum}
                  onSelect={onSelectSlot}
                  sizeClass="min-h-[64px]"
                />
              ))}
            </div>
            <div className="grid grid-rows-3 gap-1.5">
              {RIGHT_OUTER_SLOTS.map((slotNum) => (
                <LockerSlotCell
                  key={slotNum}
                  item={getItem(slotNum)}
                  isSelected={selectedSlotIndex === slotNum}
                  onSelect={onSelectSlot}
                  sizeClass="min-h-[152px]"
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
