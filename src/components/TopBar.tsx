import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Pencil,
  Plus,
  ScanLine,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import type { AppTab, StoreBranch } from '../types';
import { ImeTextInput } from './ImeTextInput';

interface TopBarProps {
  activeTab: AppTab;
  stores: StoreBranch[];
  activeStoreId: string;
  activeStoreName: string;
  onSelectStore: (storeId: string) => void;
  onAddStore: (name: string) => void;
  onRenameStore: (storeId: string, nextName: string) => void;
  onDeleteStore: (storeId: string) => void;
  onNavigate: (tab: AppTab) => void;
  onQuickScan: () => void;
}

const NAV_ITEMS: { id: AppTab; label: string }[] = [
  { id: 'diary', label: '월별 다이어리' },
  { id: 'machines', label: '현장 보충 · 기계' },
  { id: 'inventory', label: '사입 · 재고관리' },
  { id: 'analytics', label: '수익 · 보충 분석' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  stores,
  activeStoreId,
  activeStoreName,
  onSelectStore,
  onAddStore,
  onRenameStore,
  onDeleteStore,
  onNavigate,
  onQuickScan,
}) => {
  const effectiveTab = activeTab === 'day-detail' ? 'diary' : activeTab;

  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [editingStoreId, setEditingStoreId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>('');
  const [newStoreName, setNewStoreName] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setEditingStoreId(null);
        setConfirmDeleteId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setEditingStoreId(null);
        setConfirmDeleteId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleSaveRename = (storeId: string) => {
    const clean = editingName.trim();
    if (!clean) return;
    onRenameStore(storeId, clean);
    setEditingStoreId(null);
    setEditingName('');
  };

  const handleCreateStore = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newStoreName.trim();
    if (!clean) return;
    onAddStore(clean);
    setNewStoreName('');
    setMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
        {/* Zone 1: Brand wordmark + Multi-store Selector & Rename */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('diary')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            크레인노트
          </button>

          <span aria-hidden="true" className="h-4 w-px bg-slate-200 shrink-0" />

          <div className="relative shrink-0" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                setMenuOpen((prev) => !prev);
                setConfirmDeleteId(null);
              }}
              aria-expanded={menuOpen}
              aria-haspopup="true"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Store className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="max-w-[136px] truncate">{activeStoreName}</span>
              <span className="text-[11px] font-medium text-slate-500 font-mono-num">
                ({stores.length})
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
                  menuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {menuOpen && (
              <div className="absolute left-0 top-full mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
                  <p className="text-xs font-bold text-slate-900">
                    매장 선택 · 이름 수정
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    사입·창고 보관 재고는 전 매장이 공용으로 공유하며, 매장별로 기계·투입·배출·일일 결산·월별 집계가 분리 저장됩니다.
                  </p>
                </div>

                <div className="max-h-64 overflow-y-auto clean-scroll divide-y divide-slate-100">
                  {stores.map((store) => {
                    const isActive = store.id === activeStoreId;
                    const isEditing = editingStoreId === store.id;
                    const canDelete = store.id !== 'primary' && stores.length > 1;

                    return (
                      <div
                        key={store.id}
                        className={`px-3 py-2.5 ${
                          isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <ImeTextInput
                              value={editingName}
                              onChangeValue={setEditingName}
                              placeholder="매장 이름 입력..."
                              ariaLabel="매장 이름 수정"
                              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-blue-400 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveRename(store.id)}
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              저장
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStoreId(null);
                                setEditingName('');
                              }}
                              aria-label="이름 수정 취소"
                              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectStore(store.id);
                                setMenuOpen(false);
                              }}
                              className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                                  isActive
                                    ? 'bg-blue-600 text-white'
                                    : 'border border-slate-300 bg-white'
                                }`}
                              >
                                {isActive && <Check className="w-3 h-3" />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-xs truncate ${
                                    isActive
                                      ? 'font-bold text-blue-900'
                                      : 'font-medium text-slate-800'
                                  }`}
                                >
                                  {store.name}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono-num">
                                  기계 {store.machines.length}대
                                  {store.id === 'primary' ? ' · 기본 매장' : ''}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStoreId(store.id);
                                  setEditingName(store.name);
                                  setConfirmDeleteId(null);
                                }}
                                title="매장 이름 수정"
                                aria-label={`${store.name} 이름 수정`}
                                className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>

                              {canDelete && (
                                confirmDeleteId === store.id ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onDeleteStore(store.id);
                                      setConfirmDeleteId(null);
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md whitespace-nowrap cursor-pointer"
                                  >
                                    삭제 확인
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(store.id)}
                                    title="매장 삭제"
                                    aria-label={`${store.name} 삭제`}
                                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Add New Store Form */}
                <form
                  onSubmit={handleCreateStore}
                  className="p-3 bg-slate-50 border-t border-slate-200 space-y-2"
                >
                  <label className="block text-[11px] font-semibold text-slate-700">
                    새 매장 등록
                  </label>
                  <div className="flex items-center gap-1.5">
                    <ImeTextInput
                      value={newStoreName}
                      onChangeValue={setNewStoreName}
                      placeholder="예: 홍대 2호점"
                      ariaLabel="새 매장 이름"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={!newStoreName.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>추가</span>
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav
          aria-label="주요 메뉴"
          className="flex items-center gap-6 overflow-x-auto clean-scroll"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = effectiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isActive
                    ? 'text-slate-900 font-semibold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary CTA action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onQuickScan}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>명세서 스캔 · 사입</span>
          </button>
        </div>
      </div>
    </header>
  );
};
