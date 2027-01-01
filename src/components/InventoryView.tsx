import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  Plus,
  Trash2,
  Check,
  Search,
  Sparkles,
  X,
  AlertCircle,
  Pencil,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Calendar,
} from 'lucide-react';
import type {
  AppState,
  InventoryProductEdit,
  InvoiceTaxMode,
  PurchaseRecord,
  ScannedInvoiceItem,
  ScannedInvoiceResult,
} from '../types';
import {
  LOW_WAREHOUSE_STOCK_THRESHOLD,
  computeInventorySummaries,
  formatKRW,
  formatNumber,
  getKnownProductNames,
  getTodayStr,
  getWarehouseStockAlert,
  resolvePurchaseAmounts,
} from '../utils/calculations';
import { normalizeNumericField, sanitizeIsoDate } from '../utils/invoiceParser';
import { ImeTextInput } from './ImeTextInput';

interface InventoryViewProps {
  state: AppState;
  focusedDate: string; // '' for all dates, or 'YYYY-MM-DD'
  initialInputMode?: 'manual' | 'scan';
  onClearFocusedDate: () => void;
  onChangeFocusedDate: (dateStr: string) => void;
  onAddPurchases: (items: Omit<PurchaseRecord, 'id' | 'createdAt'>[]) => void;
  onUpdatePurchaseDate: (purchaseId: string, nextDate: string) => void;
  onUpdatePurchaseDetails: (
    purchaseId: string,
    patch: { date?: string; productName?: string }
  ) => void;
  onDeletePurchase: (purchaseId: string) => void;
  onEditInventoryProducts: (edits: InventoryProductEdit[]) => void;
  onDeleteInventoryProducts: (productNames: string[]) => void;
  onRecalculateInventoryFromLogs: () => void;
}

interface ProductEditDraft {
  originalName: string;
  nextName: string;
  unitPrice: string;
  warehouseQty: string;
  originalWarehouseQty: number;
  warehouseEdited: boolean;
  machineQty: number;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  state,
  focusedDate,
  initialInputMode = 'manual',
  onClearFocusedDate,
  onChangeFocusedDate,
  onAddPurchases,
  onUpdatePurchaseDate,
  onUpdatePurchaseDetails,
  onDeletePurchase,
  onEditInventoryProducts,
  onDeleteInventoryProducts,
  onRecalculateInventoryFromLogs,
}) => {
  const [inputMode, setInputMode] = useState<'manual' | 'scan'>(initialInputMode);
  const [activeSectionTab, setActiveSectionTab] = useState<'stock' | 'history' | 'suppliers'>(
    focusedDate ? 'history' : 'stock'
  );
  const [entryModalOpen, setEntryModalOpen] = useState<boolean>(false);

  useEffect(() => {
    setInputMode(initialInputMode);
  }, [initialInputMode]);

  useEffect(() => {
    if (focusedDate) {
      setActiveSectionTab('history');
    }
  }, [focusedDate]);

  // Manual form state
  const [date, setDate] = useState<string>(focusedDate || getTodayStr());
  const [supplier, setSupplier] = useState<string>('');
  const [productName, setProductName] = useState<string>('');
  const [quantity, setQuantity] = useState<string>('20');
  const [unitPrice, setUnitPrice] = useState<string>('');
  const [manualVatMode, setManualVatMode] = useState<'excluded' | 'included'>('excluded');
  const [memo, setMemo] = useState<string>('');
  const [isLockerPool, setIsLockerPool] = useState<boolean>(false);
  const [isOpeningStock, setIsOpeningStock] = useState<boolean>(false);
  const purchaseFormSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (focusedDate) {
      setDate(focusedDate);
    }
  }, [focusedDate]);

  // Invoice Scanner state
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [imageMime, setImageMime] = useState<string>('image/jpeg');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanElapsedSec, setScanElapsedSec] = useState<number>(0);
  const [scanError, setScanError] = useState<string>('');
  const [scannedSupplier, setScannedSupplier] = useState<string>('');
  const [scannedDate, setScannedDate] = useState<string>(focusedDate || getTodayStr());
  const [scannedItems, setScannedItems] = useState<ScannedInvoiceItem[]>([]);
  const [scannedStatedTotal, setScannedStatedTotal] = useState<number | null>(null);
  const [scannedStatedSupply, setScannedStatedSupply] = useState<number | null>(null);
  const [scannedStatedVat, setScannedStatedVat] = useState<number | null>(null);
  const [scannedTaxMode, setScannedTaxMode] = useState<InvoiceTaxMode>('unknown');
  const [bulkVatMode, setBulkVatMode] = useState<'excluded' | 'included'>('included');
  const [hasScanned, setHasScanned] = useState<boolean>(false);
  const [scannedSearch, setScannedSearch] = useState<string>('');
  const [scannedQtyDrafts, setScannedQtyDrafts] = useState<Record<number, string>>({});
  const [scannedPriceDrafts, setScannedPriceDrafts] = useState<Record<number, string>>({});
  const [scannedTotalDrafts, setScannedTotalDrafts] = useState<Record<number, string>>({});

  // Live Camera Modal state
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Inventory & History Filters + Selection/Edit Modal
  const [stockSearch, setStockSearch] = useState<string>('');
  const [stockFilter, setStockFilter] = useState<
    'all' | 'low-warehouse' | 'negative-warehouse' | 'in-machine' | 'locker-pool'
  >('all');
  const [editingDatePurchase, setEditingDatePurchase] = useState<PurchaseRecord | null>(null);
  const [editDateValue, setEditDateValue] = useState<string>('');
  const [editProductNameValue, setEditProductNameValue] = useState<string>('');
  const [editFocusField, setEditFocusField] = useState<'date' | 'name'>('name');
  const [editDateError, setEditDateError] = useState<string>('');

  const openEditPurchaseDateModal = (
    purchase: PurchaseRecord,
    focusField: 'date' | 'name' = 'date'
  ) => {
    setEditingDatePurchase(purchase);
    setEditDateValue(purchase.date);
    setEditProductNameValue(purchase.productName);
    setEditFocusField(focusField);
    setEditDateError('');
  };

  const handleSubmitEditPurchaseDate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDatePurchase) return;
    const trimmedName = editProductNameValue.trim();
    if (!trimmedName) {
      setEditDateError('제품명을 입력해주세요.');
      return;
    }
    const trimmedDate = editDateValue.trim();
    if (!trimmedDate) {
      setEditDateError('입고 날짜를 선택해주세요.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
      setEditDateError('YYYY-MM-DD 형식으로 입력해주세요.');
      return;
    }
    const [y, m, d] = trimmedDate.split('-').map(Number);
    const checkDate = new Date(y, m - 1, d);
    if (
      checkDate.getFullYear() !== y ||
      checkDate.getMonth() !== m - 1 ||
      checkDate.getDate() !== d
    ) {
      setEditDateError('존재하지 않는 날짜입니다. 다시 확인해주세요.');
      return;
    }
    const dateChanged = trimmedDate !== editingDatePurchase.date;
    const nameChanged = trimmedName !== editingDatePurchase.productName;
    if (dateChanged || nameChanged) {
      onUpdatePurchaseDetails(editingDatePurchase.id, {
        ...(dateChanged ? { date: trimmedDate } : {}),
        ...(nameChanged ? { productName: trimmedName } : {}),
      });
    }
    setEditingDatePurchase(null);
    setEditDateError('');
  };
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(() => new Set());
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState<boolean>(false);
  const [editModalOpen, setEditModalOpen] = useState<boolean>(false);
  const [editDrafts, setEditDrafts] = useState<ProductEditDraft[]>([]);
  const [adjustTarget, setAdjustTarget] = useState<{
    productName: string;
    currentWarehouseQty: number;
    unitPrice: number;
  } | null>(null);
  const [adjustQtyInput, setAdjustQtyInput] = useState<string>('0');

  const knownProducts = useMemo(() => getKnownProductNames(state), [state]);
  const { products, stores, totals } = useMemo(
    () => computeInventorySummaries(state),
    [state]
  );

  const manualQtyNum = Math.max(0, Math.round(Number(quantity) || 0));
  const manualPriceNum = Math.max(0, Math.round(Number(unitPrice) || 0));

  const manualBreakdown = useMemo(() => {
    if (manualVatMode === 'excluded') {
      const supplyAmount = manualQtyNum * manualPriceNum;
      const vatAmount = Math.round(supplyAmount * 0.1);
      const totalAmount = supplyAmount + vatAmount;
      const effectiveUnitPrice =
        manualQtyNum > 0
          ? Math.round(totalAmount / manualQtyNum)
          : Math.round(manualPriceNum * 1.1);
      const perUnitSupply = manualPriceNum;
      const perUnitVat = Math.max(0, effectiveUnitPrice - perUnitSupply);
      return {
        supplyAmount,
        vatAmount,
        totalAmount,
        effectiveUnitPrice,
        perUnitSupply,
        perUnitVat,
      };
    }
    const totalAmount = manualQtyNum * manualPriceNum;
    const supplyAmount = Math.round(totalAmount / 1.1);
    const vatAmount = Math.max(0, totalAmount - supplyAmount);
    const effectiveUnitPrice = manualPriceNum;
    const perUnitSupply =
      manualQtyNum > 0
        ? Math.round(supplyAmount / manualQtyNum)
        : Math.round(manualPriceNum / 1.1);
    const perUnitVat = Math.max(0, effectiveUnitPrice - perUnitSupply);
    return {
      supplyAmount,
      vatAmount,
      totalAmount,
      effectiveUnitPrice,
      perUnitSupply,
      perUnitVat,
    };
  }, [manualVatMode, manualQtyNum, manualPriceNum]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = productName.trim();
    if (!clean || manualQtyNum <= 0) return;

    onAddPurchases([
      {
        date: date || getTodayStr(),
        productName: clean,
        quantity: manualQtyNum,
        unitPrice: manualBreakdown.effectiveUnitPrice,
        supplyAmount: manualBreakdown.supplyAmount,
        vatAmount: manualBreakdown.vatAmount,
        totalAmount: manualBreakdown.totalAmount,
        vatIncluded: manualVatMode === 'included',
        supplier: supplier.trim(),
        source: 'manual',
        memo: memo.trim() || undefined,
        ...(isLockerPool ? { isLockerPool: true } : {}),
        ...(isOpeningStock ? { isOpeningStock: true } : {}),
      },
    ]);

    setProductName('');
    setQuantity('20');
    setUnitPrice('');
    setMemo('');
    setIsLockerPool(false);
    setIsOpeningStock(false);
    setEntryModalOpen(false);
  };

  const handlePrefillShortagePurchase = (product: {
    productName: string;
    warehouseQty: number;
    latestUnitPrice: number;
    isLockerPool?: boolean;
  }) => {
    const shortageQty = Math.max(1, Math.abs(Math.round(product.warehouseQty || 0)));
    setInputMode('manual');
    setDate(getTodayStr());
    setProductName(product.productName);
    setQuantity(String(shortageQty));
    const vatIncPrice = Math.max(0, Math.round(product.latestUnitPrice || 0));
    setUnitPrice(vatIncPrice > 0 ? String(vatIncPrice) : '');
    setManualVatMode('included');
    setIsLockerPool(Boolean(product.isLockerPool));
    setIsOpeningStock(false);
    setMemo('마이너스 재고 사입 보충');
    setEntryModalOpen(true);
  };

  const handleOpenAdjustModal = (product: {
    productName: string;
    warehouseQty: number;
    latestUnitPrice: number;
  }) => {
    setAdjustTarget({
      productName: product.productName,
      currentWarehouseQty: Math.round(product.warehouseQty || 0),
      unitPrice: Math.max(0, Math.round(product.latestUnitPrice || 0)),
    });
    setAdjustQtyInput('0');
  };

  const handleSubmitAdjustModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const targetQty = Math.round(Number(adjustQtyInput) || 0);
    onEditInventoryProducts([
      {
        originalName: adjustTarget.productName,
        nextName: adjustTarget.productName,
        unitPrice: adjustTarget.unitPrice,
        warehouseQty: targetQty,
        isAdjustment: true,
      },
    ]);
    setAdjustTarget(null);
  };

  const loadImageFile = (file: File) => {
    setScanError('');
    setHasScanned(false);
    setScannedItems([]);
    const fallbackMime = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
    setImageMime(fallbackMime);

    const reader = new FileReader();
    reader.onerror = () => {
      setScanError('이미지 파일 읽기 단계 오류: 선택한 파일을 읽지 못했습니다.');
    };
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const rawDataUrl = reader.result;

      // Downscale oversized camera photos while preserving crisp Korean OCR legibility
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1600;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          if (scale < 1 || rawDataUrl.length > 700_000) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round((img.width || 1280) * scale));
            canvas.height = Math.max(1, Math.round((img.height || 720) * scale));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              let compressed = canvas.toDataURL('image/jpeg', 0.85);
              if (compressed.length > 3_200_000) {
                compressed = canvas.toDataURL('image/jpeg', 0.72);
              }
              setPreviewUrl(compressed);
              setImageMime('image/jpeg');
              return;
            }
          }
        } catch {
          // Fall back to raw data URL below
        }
        setPreviewUrl(rawDataUrl);
      };
      img.onerror = () => {
        setPreviewUrl(rawDataUrl);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraOpen(false);
    setCameraError('');
  };

  const openLiveCamera = async () => {
    setCameraError('');
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError(
        '카메라 접근 권한을 허용하거나, 아래 "파일/촬영 업로드" 버튼을 이용해주세요.'
      );
    }
  };

  const captureFromWebcam = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const rawW = video.videoWidth || 1600;
    const rawH = video.videoHeight || 1200;
    const scale = Math.min(1, 1600 / Math.max(rawW, rawH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      setPreviewUrl(dataUrl);
      setImageMime('image/jpeg');
      setHasScanned(false);
      setScannedItems([]);
      setScanError('');
    }
    stopCamera();
  };

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraOpen]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!isScanning) {
      setScanElapsedSec(0);
      return;
    }
    setScanElapsedSec(0);
    const id = window.setInterval(() => {
      setScanElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isScanning]);

  const analyzeInvoiceWithAI = async () => {
    if (!previewUrl) return;
    setIsScanning(true);
    setScanError('');
    setScannedQtyDrafts({});
    setScannedPriceDrafts({});
    setScannedTotalDrafts({});
    setScannedSearch('');

    const fallbackDate = sanitizeIsoDate(focusedDate, getTodayStr());
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 60000);

    try {
      let res: Response;
      try {
        res = await fetch('/api/scan-invoice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            imageBase64: previewUrl,
            mimeType: imageMime || 'image/jpeg',
            defaultDate: fallbackDate,
          }),
        });
      } catch (networkErr) {
        if (networkErr instanceof DOMException && networkErr.name === 'AbortError') {
          throw new Error(
            '요청 시간 초과(60초): 명세서 분석 응답이 지연되고 있습니다. 이미지를 다시 선택하거나 재시도해 주세요.'
          );
        }
        const msg = networkErr instanceof Error ? networkErr.message : '네트워크 연결 실패';
        throw new Error(`서버 요청 단계 오류: 명세서 분석 API에 연결하지 못했습니다. (${msg})`);
      } finally {
        window.clearTimeout(timeoutId);
      }

      const rawResponseText = await res.text();
      let data: Partial<ScannedInvoiceResult> & { error?: string };
      try {
        data = JSON.parse(rawResponseText) as Partial<ScannedInvoiceResult> & { error?: string };
      } catch {
        throw new Error(
          `서버 응답 파싱 단계 오류 (HTTP ${res.status}): 서버가 유효한 JSON을 반환하지 않았습니다.`
        );
      }

      if (!res.ok) {
        throw new Error(data?.error || `명세서 분석 요청 실패 (HTTP ${res.status})`);
      }

      const safeItems: ScannedInvoiceItem[] = Array.isArray(data.items)
        ? data.items
            .filter((row) => row && typeof row.productName === 'string' && row.productName.trim())
            .map((row) => {
              const qtyVal = normalizeNumericField(row.quantity);
              const quantity = qtyVal !== null ? Math.max(0, Math.round(qtyVal)) : 0;
              const unitVal = normalizeNumericField(row.unitPrice);
              let unitPrice = unitVal !== null ? Math.max(0, Math.round(unitVal)) : null;
              const totalVal = normalizeNumericField(
                row.totalPrice ?? (row as unknown as { totalAmount?: unknown }).totalAmount
              );
              let totalPrice = totalVal !== null ? Math.max(0, Math.round(totalVal)) : null;
              const supplyVal = normalizeNumericField(row.supplyAmount);
              let supplyAmount = supplyVal !== null ? Math.max(0, Math.round(supplyVal)) : null;
              const vatVal = normalizeNumericField(row.vatAmount);
              let vatAmount = vatVal !== null ? Math.max(0, Math.round(vatVal)) : null;

              if (unitPrice === null && totalPrice !== null && quantity > 0) {
                unitPrice = Math.round(totalPrice / quantity);
              } else if (totalPrice === null && unitPrice !== null && quantity > 0) {
                totalPrice = Math.round(quantity * unitPrice);
              }
              if (totalPrice !== null && (supplyAmount === null || vatAmount === null)) {
                supplyAmount = Math.round(totalPrice / 1.1);
                vatAmount = Math.max(0, totalPrice - supplyAmount);
              }

              const rawUnitVal = normalizeNumericField(row.rawUnitPrice);
              const rawTotalVal = normalizeNumericField(row.rawTotalAmount);

              return {
                productName: row.productName.trim(),
                quantity,
                unitPrice,
                totalPrice,
                supplyAmount,
                vatAmount,
                priceIncludesVat: row.priceIncludesVat,
                rawUnitPrice: rawUnitVal !== null ? Math.round(rawUnitVal) : unitPrice,
                rawTotalAmount: rawTotalVal !== null ? Math.round(rawTotalVal) : totalPrice,
              };
            })
        : [];

      const statedTotal = normalizeNumericField(data.statedTotalAmount);
      const statedSupply = normalizeNumericField(data.statedSupplyTotal);
      const statedVat = normalizeNumericField(data.statedVatTotal);
      const detectedTaxMode: InvoiceTaxMode =
        data.taxMode === 'vat-excluded' || data.taxMode === 'vat-included'
          ? data.taxMode
          : 'unknown';

      setScannedSupplier(typeof data.supplier === 'string' ? data.supplier : '');
      setScannedDate(sanitizeIsoDate(data.date, fallbackDate));
      setScannedStatedTotal(statedTotal !== null && statedTotal > 0 ? Math.round(statedTotal) : null);
      setScannedStatedSupply(statedSupply !== null && statedSupply > 0 ? Math.round(statedSupply) : null);
      setScannedStatedVat(statedVat !== null && statedVat > 0 ? Math.round(statedVat) : null);
      setScannedTaxMode(detectedTaxMode);
      setBulkVatMode(detectedTaxMode === 'vat-excluded' ? 'excluded' : 'included');
      setScannedItems(safeItems);
      setHasScanned(true);
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : '명세서 분석 중 알 수 없는 오류가 발생했습니다.'
      );
    } finally {
      setIsScanning(false);
    }
  };

  const applyBulkVatModeToScanned = (mode: 'excluded' | 'included') => {
    setBulkVatMode(mode);
    setScannedQtyDrafts({});
    setScannedPriceDrafts({});
    setScannedTotalDrafts({});
    setScannedItems((prev) =>
      prev.map((item) => {
        const qty = Math.max(0, item.quantity);
        const baseLine =
          item.rawTotalAmount !== undefined && item.rawTotalAmount !== null
            ? item.rawTotalAmount
            : item.rawUnitPrice !== undefined && item.rawUnitPrice !== null && qty > 0
              ? item.rawUnitPrice * qty
              : item.totalPrice;

        if (baseLine === null || baseLine === undefined) {
          if (item.rawUnitPrice !== undefined && item.rawUnitPrice !== null) {
            const unit =
              mode === 'excluded'
                ? Math.round(item.rawUnitPrice * 1.1)
                : item.rawUnitPrice;
            return { ...item, unitPrice: unit };
          }
          return item;
        }

        if (mode === 'excluded') {
          const supplyAmount = Math.round(baseLine);
          const vatAmount = Math.round(supplyAmount * 0.1);
          const totalPrice = supplyAmount + vatAmount;
          const unitPrice =
            qty > 0
              ? Math.round(totalPrice / qty)
              : item.rawUnitPrice !== undefined && item.rawUnitPrice !== null
                ? Math.round(item.rawUnitPrice * 1.1)
                : null;
          return {
            ...item,
            supplyAmount,
            vatAmount,
            totalPrice,
            unitPrice,
            priceIncludesVat: false,
          };
        }

        const totalPrice = Math.round(baseLine);
        const supplyAmount = Math.round(totalPrice / 1.1);
        const vatAmount = Math.max(0, totalPrice - supplyAmount);
        const unitPrice =
          qty > 0
            ? Math.round(totalPrice / qty)
            : item.rawUnitPrice !== undefined && item.rawUnitPrice !== null
              ? item.rawUnitPrice
              : null;
        return {
          ...item,
          supplyAmount,
          vatAmount,
          totalPrice,
          unitPrice,
          priceIncludesVat: true,
        };
      })
    );
  };

  const updateScannedRow = (
    idx: number,
    patch: Partial<ScannedInvoiceItem>,
    editedField?: 'quantity' | 'unitPrice' | 'totalPrice'
  ) => {
    setScannedItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next: ScannedInvoiceItem = { ...item, ...patch };
        if (editedField === 'quantity') {
          if (next.unitPrice !== null) {
            next.totalPrice = next.quantity * next.unitPrice;
          } else if (next.totalPrice !== null && next.quantity > 0) {
            next.unitPrice = Math.round(next.totalPrice / next.quantity);
          }
        } else if (editedField === 'unitPrice') {
          if (next.unitPrice !== null) {
            next.totalPrice = next.quantity * next.unitPrice;
          }
        } else if (editedField === 'totalPrice') {
          if (next.totalPrice !== null && next.quantity > 0) {
            next.unitPrice = Math.round(next.totalPrice / next.quantity);
          }
        }

        if (editedField && next.totalPrice !== null) {
          const supply = Math.round(next.totalPrice / 1.1);
          const vat = Math.max(0, next.totalPrice - supply);
          next.supplyAmount = supply;
          next.vatAmount = vat;
          if (editedField !== 'quantity') {
            next.rawTotalAmount = bulkVatMode === 'excluded' ? supply : next.totalPrice;
            next.rawUnitPrice =
              next.quantity > 0
                ? Math.round((next.rawTotalAmount ?? next.totalPrice) / next.quantity)
                : next.unitPrice;
          }
        }
        return next;
      })
    );
  };

  const handleRemoveScannedRow = (idx: number) => {
    setScannedItems((prev) => prev.filter((_, i) => i !== idx));
    setScannedQtyDrafts({});
    setScannedPriceDrafts({});
    setScannedTotalDrafts({});
  };

  const handleConfirmScanned = () => {
    const valid = scannedItems.filter((item) => item.productName.trim() && item.quantity > 0);
    if (valid.length === 0) {
      setScanError('일괄 사입 등록할 품목의 제품명과 수량(1개 이상)을 입력해 주세요.');
      return;
    }

    onAddPurchases(
      valid.map((item) => {
        const resolvedTotalAmount =
          item.totalPrice !== null
            ? Math.round(item.totalPrice)
            : item.unitPrice !== null
              ? Math.round(item.quantity * item.unitPrice)
              : 0;
        const resolvedSupplyAmount =
          item.supplyAmount !== undefined && item.supplyAmount !== null
            ? Math.round(item.supplyAmount)
            : Math.round(resolvedTotalAmount / 1.1);
        const resolvedVatAmount =
          item.vatAmount !== undefined && item.vatAmount !== null
            ? Math.round(item.vatAmount)
            : Math.max(0, resolvedTotalAmount - resolvedSupplyAmount);
        const resolvedUnitPrice =
          item.quantity > 0
            ? Math.round(resolvedTotalAmount / item.quantity)
            : item.unitPrice ?? 0;

        const cleanItemName = item.productName.trim();
        const matchedExisting = products.find(
          (p) => p.productName.toLowerCase() === cleanItemName.toLowerCase()
        );

        return {
          date: sanitizeIsoDate(scannedDate, getTodayStr()),
          productName: cleanItemName,
          quantity: item.quantity,
          unitPrice: resolvedUnitPrice,
          supplyAmount: resolvedSupplyAmount,
          vatAmount: resolvedVatAmount,
          totalAmount: resolvedTotalAmount,
          vatIncluded: bulkVatMode === 'included',
          supplier: scannedSupplier.trim(),
          source: 'invoice-scan',
          ...(matchedExisting?.isLockerPool ? { isLockerPool: true } : {}),
        };
      })
    );

    setPreviewUrl('');
    setScannedItems([]);
    setHasScanned(false);
    setScannedSupplier('');
    setScannedStatedTotal(null);
    setScannedStatedSupply(null);
    setScannedStatedVat(null);
    setScannedTaxMode('unknown');
    setScannedSearch('');
    setScannedQtyDrafts({});
    setScannedPriceDrafts({});
    setScannedTotalDrafts({});
    setScanError('');
    setEntryModalOpen(false);
  };

  const filteredScannedRows = useMemo(() => {
    const q = scannedSearch.trim().toLowerCase();
    return scannedItems
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => (!q ? true : item.productName.toLowerCase().includes(q)));
  }, [scannedItems, scannedSearch]);

  const negativeWarehouseCount = useMemo(
    () =>
      products.filter((p) => getWarehouseStockAlert(p.warehouseQty).status === 'negative')
        .length,
    [products]
  );

  const lowWarehouseCount = useMemo(
    () => products.filter((p) => getWarehouseStockAlert(p.warehouseQty).isLow).length,
    [products]
  );

  const actualTotalPurchasedAmount = useMemo(
    () =>
      state.purchases.reduce(
        (acc, p) => (p.isOpeningStock === true ? acc : acc + resolvePurchaseAmounts(p).totalAmount),
        0
      ),
    [state.purchases]
  );

  const filteredProducts = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return products.filter((p) => {
      const alert = getWarehouseStockAlert(p.warehouseQty);
      if (stockFilter === 'low-warehouse' && !alert.isLow) return false;
      if (stockFilter === 'negative-warehouse' && alert.status !== 'negative') return false;
      if (stockFilter === 'in-machine' && p.machineQty <= 0) return false;
      if (stockFilter === 'locker-pool' && !p.isLockerPool) return false;
      if (q && !p.productName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, stockSearch, stockFilter]);

  const filteredProductTotals = useMemo(() => {
    const byStore: Record<string, number> = {};
    const amountByStore: Record<string, number> = {};
    for (const st of stores) {
      byStore[st.id] = 0;
      amountByStore[st.id] = 0;
    }
    let purchasedQty = 0;
    let dispensedQty = 0;
    let warehouseQty = 0;
    let warehouseAmount = 0;
    let combinedQty = 0;
    let combinedAmount = 0;

    for (const p of filteredProducts) {
      purchasedQty += p.totalPurchasedQty;
      dispensedQty += p.totalDispensedQty;
      warehouseQty += p.warehouseQty;
      warehouseAmount += p.warehouseAmount;
      combinedQty += p.combinedQty;
      combinedAmount += p.combinedAmount;
      for (const st of stores) {
        const s = p.machineQtyByStore[st.id];
        byStore[st.id] += s?.qty ?? 0;
        amountByStore[st.id] += s?.amount ?? 0;
      }
    }

    return {
      purchasedQty,
      dispensedQty,
      warehouseQty,
      warehouseAmount,
      byStore,
      amountByStore,
      combinedQty,
      combinedAmount,
    };
  }, [filteredProducts, stores]);

  // Keep selected set synced with existing products
  useEffect(() => {
    const validNames = new Set(products.map((p) => p.productName));
    setSelectedProducts((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const name of prev) {
        if (validNames.has(name)) {
          next.add(name);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [products]);

  const allFilteredSelected =
    filteredProducts.length > 0 &&
    filteredProducts.every((p) => selectedProducts.has(p.productName));

  const toggleSelectAllFiltered = () => {
    setConfirmDeleteSelected(false);
    setSelectedProducts((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const p of filteredProducts) {
          next.delete(p.productName);
        }
      } else {
        for (const p of filteredProducts) {
          next.add(p.productName);
        }
      }
      return next;
    });
  };

  const toggleSelectProduct = (name: string) => {
    setConfirmDeleteSelected(false);
    setSelectedProducts((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  };

  const openEditModalForSelected = () => {
    const selectedList = products.filter((p) => selectedProducts.has(p.productName));
    if (selectedList.length === 0) return;
    setEditDrafts(
      selectedList.map((p) => ({
        originalName: p.productName,
        nextName: p.productName,
        unitPrice: String(p.latestUnitPrice),
        warehouseQty: String(Math.max(0, p.warehouseQty)),
        originalWarehouseQty: p.warehouseQty,
        warehouseEdited: false,
        machineQty: p.machineQty,
      }))
    );
    setConfirmDeleteSelected(false);
    setEditModalOpen(true);
  };

  const handleSaveProductEdits = (e: React.FormEvent) => {
    e.preventDefault();
    const validEdits: InventoryProductEdit[] = editDrafts
      .filter((d) => d.nextName.trim().length > 0)
      .map((d) => ({
        originalName: d.originalName,
        nextName: d.nextName.trim(),
        unitPrice: Math.max(0, Math.round(Number(d.unitPrice) || 0)),
        warehouseQty: d.warehouseEdited
          ? Math.max(0, Math.round(Number(d.warehouseQty) || 0))
          : d.originalWarehouseQty,
      }));
    if (validEdits.length === 0) return;
    onEditInventoryProducts(validEdits);
    setEditModalOpen(false);
    setSelectedProducts(new Set());
  };

  const handleConfirmDeleteSelected = () => {
    const names = Array.from(selectedProducts);
    if (names.length === 0) return;
    onDeleteInventoryProducts(names);
    setSelectedProducts(new Set());
    setConfirmDeleteSelected(false);
  };

  const purchaseHistory = useMemo(() => {
    return [...state.purchases]
      .filter((p) => (focusedDate ? p.date === focusedDate : true))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [state.purchases, focusedDate]);

  const [expandedHistoryGroups, setExpandedHistoryGroups] = useState<Set<string>>(
    () => new Set()
  );

  const purchaseHistoryGroups = useMemo(() => {
    const UNSPECIFIED = '거래처 미지정';
    const map = new Map<
      string,
      {
        key: string;
        date: string;
        supplier: string;
        isUnspecifiedSupplier: boolean;
        latestCreatedAt: string;
        items: Array<{
          record: PurchaseRecord;
          resolved: ReturnType<typeof resolvePurchaseAmounts>;
        }>;
        totalQty: number;
        totalSupply: number;
        totalVat: number;
        totalAmount: number;
        actualSpendAmount: number;
        hasOpeningStock: boolean;
        allOpeningStock: boolean;
        hasLockerPool: boolean;
        hasScan: boolean;
        hasManual: boolean;
        distinctProductNames: string[];
      }
    >();

    for (const p of purchaseHistory) {
      const dateKey = p.date || '날짜 미지정';
      const cleanSupplier = (p.supplier || '').trim();
      const isUnspecifiedSupplier = !cleanSupplier;
      const supplierLabel = isUnspecifiedSupplier ? UNSPECIFIED : cleanSupplier;
      const groupKey = `${dateKey}::${supplierLabel}`;
      const resolved = resolvePurchaseAmounts(p);

      let g = map.get(groupKey);
      if (!g) {
        g = {
          key: groupKey,
          date: dateKey,
          supplier: supplierLabel,
          isUnspecifiedSupplier,
          latestCreatedAt: p.createdAt || '',
          items: [],
          totalQty: 0,
          totalSupply: 0,
          totalVat: 0,
          totalAmount: 0,
          actualSpendAmount: 0,
          hasOpeningStock: false,
          allOpeningStock: true,
          hasLockerPool: false,
          hasScan: false,
          hasManual: false,
          distinctProductNames: [],
        };
        map.set(groupKey, g);
      }

      g.items.push({ record: p, resolved });
      if ((p.createdAt || '') > g.latestCreatedAt) {
        g.latestCreatedAt = p.createdAt || '';
      }
      g.totalQty += resolved.quantity;
      g.totalSupply += resolved.supplyAmount;
      g.totalVat += resolved.vatAmount;
      g.totalAmount += resolved.totalAmount;
      if (p.isOpeningStock) {
        g.hasOpeningStock = true;
      } else {
        g.allOpeningStock = false;
        g.actualSpendAmount += resolved.totalAmount;
      }
      if (p.isLockerPool) g.hasLockerPool = true;
      if (p.source === 'invoice-scan') g.hasScan = true;
      else g.hasManual = true;
      const prodNameTrimmed = p.productName.trim();
      if (
        prodNameTrimmed &&
        !g.distinctProductNames.some(
          (n) => n.toLowerCase() === prodNameTrimmed.toLowerCase()
        )
      ) {
        g.distinctProductNames.push(prodNameTrimmed);
      }
    }

    const groups = Array.from(map.values()).sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      const createdCmp = b.latestCreatedAt.localeCompare(a.latestCreatedAt);
      if (createdCmp !== 0) return createdCmp;
      if (a.isUnspecifiedSupplier !== b.isUnspecifiedSupplier) {
        return a.isUnspecifiedSupplier ? 1 : -1;
      }
      return a.supplier.localeCompare(b.supplier, 'ko');
    });

    for (const g of groups) {
      g.items.sort((a, b) =>
        (b.record.createdAt || '').localeCompare(a.record.createdAt || '')
      );
    }
    return groups;
  }, [purchaseHistory]);

  const toggleHistoryGroup = (groupKey: string) => {
    setExpandedHistoryGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const expandAllHistoryGroups = () => {
    setExpandedHistoryGroups(new Set(purchaseHistoryGroups.map((g) => g.key)));
  };

  const collapseAllHistoryGroups = () => {
    setExpandedHistoryGroups(new Set());
  };

  const [supplierSummaryMonth, setSupplierSummaryMonth] = useState<string>(() =>
    (focusedDate || getTodayStr()).slice(0, 7)
  );
  const [expandedSuppliers, setExpandedSuppliers] = useState<Set<string>>(() => new Set());
  const [supplierDetailScope, setSupplierDetailScope] = useState<Record<string, 'month' | 'all'>>({});

  useEffect(() => {
    if (focusedDate && focusedDate.length >= 7) {
      setSupplierSummaryMonth(focusedDate.slice(0, 7));
    }
  }, [focusedDate]);

  const toggleSupplierExpand = (supplierKey: string) => {
    setExpandedSuppliers((prev) => {
      const next = new Set(prev);
      if (next.has(supplierKey)) {
        next.delete(supplierKey);
      } else {
        next.add(supplierKey);
      }
      return next;
    });
  };

  const supplierSummaries = useMemo(() => {
    const UNSPECIFIED = '거래처 미지정';
    const map = new Map<
      string,
      {
        supplier: string;
        isUnspecified: boolean;
        monthCount: number;
        monthQty: number;
        monthAmount: number;
        totalCount: number;
        totalQty: number;
        totalAmount: number;
        monthPurchases: PurchaseRecord[];
        allPurchases: PurchaseRecord[];
      }
    >();

    for (const p of state.purchases) {
      const cleanSupplier = (p.supplier || '').trim();
      const isUnspecified = !cleanSupplier;
      const key = isUnspecified ? UNSPECIFIED : cleanSupplier;
      const resolved = resolvePurchaseAmounts(p);
      const qty = resolved.quantity;
      const amt = resolved.totalAmount;
      const inMonth = Boolean(supplierSummaryMonth) && p.date.startsWith(supplierSummaryMonth);

      const entry = map.get(key) ?? {
        supplier: key,
        isUnspecified,
        monthCount: 0,
        monthQty: 0,
        monthAmount: 0,
        totalCount: 0,
        totalQty: 0,
        totalAmount: 0,
        monthPurchases: [],
        allPurchases: [],
      };

      const isOpening = p.isOpeningStock === true;
      entry.allPurchases.push(p);
      if (!isOpening) {
        entry.totalCount += 1;
        entry.totalQty += qty;
        entry.totalAmount += amt;
      }
      if (inMonth) {
        entry.monthPurchases.push(p);
        if (!isOpening) {
          entry.monthCount += 1;
          entry.monthQty += qty;
          entry.monthAmount += amt;
        }
      }

      map.set(key, entry);
    }

    const rows = Array.from(map.values()).sort((a, b) => {
      if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? 1 : -1;
      return a.supplier.localeCompare(b.supplier, 'ko-KR');
    });

    const grand = rows.reduce(
      (acc, r) => ({
        monthCount: acc.monthCount + r.monthCount,
        monthQty: acc.monthQty + r.monthQty,
        monthAmount: acc.monthAmount + r.monthAmount,
        totalCount: acc.totalCount + r.totalCount,
        totalQty: acc.totalQty + r.totalQty,
        totalAmount: acc.totalAmount + r.totalAmount,
      }),
      {
        monthCount: 0,
        monthQty: 0,
        monthAmount: 0,
        totalCount: 0,
        totalQty: 0,
        totalAmount: 0,
      }
    );

    return { rows, grand };
  }, [state.purchases, supplierSummaryMonth]);

  const groupPurchasesByDate = (items: PurchaseRecord[]) => {
    const byDate = new Map<
      string,
      {
        date: string;
        items: Array<{
          record: PurchaseRecord;
          resolved: ReturnType<typeof resolvePurchaseAmounts>;
        }>;
        totalQty: number;
        totalSupply: number;
        totalVat: number;
        totalAmount: number;
      }
    >();

    for (const p of items) {
      const resolved = resolvePurchaseAmounts(p);
      const dateKey = p.date || '날짜 미지정';
      const group = byDate.get(dateKey) ?? {
        date: dateKey,
        items: [],
        totalQty: 0,
        totalSupply: 0,
        totalVat: 0,
        totalAmount: 0,
      };
      group.items.push({ record: p, resolved });
      group.totalQty += resolved.quantity;
      group.totalSupply += resolved.supplyAmount;
      group.totalVat += resolved.vatAmount;
      group.totalAmount += resolved.totalAmount;
      byDate.set(dateKey, group);
    }

    const groups = Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
    for (const g of groups) {
      g.items.sort((a, b) => (b.record.createdAt || '').localeCompare(a.record.createdAt || ''));
    }
    return groups;
  };

  const scannedTotals = useMemo(() => {
    let supplySum = 0;
    let vatSum = 0;
    let totalSum = 0;
    for (const it of scannedItems) {
      const total = it.totalPrice ?? it.quantity * (it.unitPrice ?? 0);
      const supply =
        it.supplyAmount !== undefined && it.supplyAmount !== null
          ? it.supplyAmount
          : Math.round(total / 1.1);
      const vat =
        it.vatAmount !== undefined && it.vatAmount !== null
          ? it.vatAmount
          : Math.max(0, total - supply);
      supplySum += supply;
      vatSum += vat;
      totalSum += total;
    }
    return { supplySum, vatSum, totalSum };
  }, [scannedItems]);

  const focusedPurchaseTotal = useMemo(
    () =>
      purchaseHistory.reduce(
        (acc, p) => (p.isOpeningStock === true ? acc : acc + resolvePurchaseAmounts(p).totalAmount),
        0
      ),
    [purchaseHistory]
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
            [공용 창고 · 현재 매장: {state.storeName}] 보관 재고(전 매장 공용) · 기계 투입 재고 · 사입 등록(부가세 포함)
          </p>
          <h1 className="mt-0.5 text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            사입 · 재고관리
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {focusedDate && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800">
              <span className="font-mono-num font-semibold">{focusedDate}</span>
              <span className="hidden sm:inline">필터 적용 중</span>
              <button
                type="button"
                onClick={onClearFocusedDate}
                className="ml-0.5 text-blue-600 hover:text-blue-900 font-semibold underline cursor-pointer whitespace-nowrap"
              >
                해제
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setInputMode('manual');
              setEntryModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>사입 직접 등록</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('scan');
              setEntryModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>명세서 스캔</span>
          </button>
        </div>
      </div>

      {/* 4-Column (PC) / Compact 2x2 (Mobile & Tablet) Dual Stock Valuation Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
            공용 창고 보관 재고
          </p>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold text-slate-900 font-mono-num truncate">
            {formatKRW(totals.warehouseAmount)}
          </p>
          <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-slate-500 font-mono-num truncate">
            보관 {formatNumber(totals.warehouseQty)}개 · 공용
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
            전 매장 기계내재고 ({stores.length}곳)
          </p>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold text-blue-700 font-mono-num truncate">
            {formatKRW(totals.machineAmount)}
          </p>
          <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-slate-500 font-mono-num truncate">
            잔여 {formatNumber(totals.machineQty)}개
            {stores.length > 1 && (
              <span className="hidden sm:block text-[11px] text-slate-400 mt-0.5 truncate">
                {stores
                  .map(
                    (st) =>
                      `${st.name} ${formatNumber(totals.machineQtyByStore[st.id]?.qty ?? 0)}개`
                  )
                  .join(' · ')}
              </span>
            )}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
            총 합계 재고
          </p>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold text-emerald-700 font-mono-num truncate">
            {formatKRW(totals.combinedAmount)}
          </p>
          <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-slate-500 font-mono-num truncate">
            합계 {formatNumber(totals.combinedQty)}개 · 배출 {formatNumber(totals.totalDispensedQty)}개
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 min-w-0">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 truncate">
            {focusedDate ? `${focusedDate} 실지출 사입액` : '누적 총 사입액 (VAT포함)'}
          </p>
          <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold text-rose-700 font-mono-num truncate">
            {formatKRW(focusedDate ? focusedPurchaseTotal : actualTotalPurchasedAmount)}
          </p>
          <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-slate-500 font-mono-num truncate">
            {focusedDate
              ? `${purchaseHistory.length}건 (기초 제외)`
              : `사입 ${formatNumber(totals.totalPurchasedQty)}개 (기초 제외)`}
          </p>
        </div>
      </div>

      {/* Segmented Sub-Tab Navigation */}
      <div
        className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-xl"
        role="tablist"
        aria-label="사입 및 재고관리 섹션 선택"
      >
        {(
          [
            {
              id: 'stock' as const,
              label: `보관·투입 재고 (${filteredProducts.length}종)`,
              shortLabel: `재고 (${filteredProducts.length})`,
            },
            {
              id: 'history' as const,
              label: `사입 내역서 (${purchaseHistory.length}건)`,
              shortLabel: `내역서 (${purchaseHistory.length})`,
            },
            {
              id: 'suppliers' as const,
              label: `거래처별 합계 (${supplierSummaries.rows.length}곳)`,
              shortLabel: `거래처 (${supplierSummaries.rows.length})`,
            },
          ]
        ).map((tab) => {
          const isActive = activeSectionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveSectionTab(tab.id)}
              className={`py-2.5 px-2 sm:px-4 text-xs sm:text-sm font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap truncate ${
                isActive
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="sm:hidden">{tab.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Purchase Entry Modal (Manual vs Invoice Scan) */}
      {entryModalOpen && (
      <div
        className="fixed inset-0 z-50 bg-slate-900/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={() => setEntryModalOpen(false)}
      >
      <section
        ref={purchaseFormSectionRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-5xl max-h-[92vh] overflow-y-auto"
      >
        <div className="sticky top-0 z-20 bg-white px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">사입 제품 등록</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              직접 입력하거나 거래명세서를 촬영/업로드하여 AI로 품목·수량·단가를 자동 입력합니다.
            </p>
          </div>

          <div className="flex items-center gap-2 ml-auto">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setInputMode('manual')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                inputMode === 'manual'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              직접 입력
            </button>
            <button
              type="button"
              onClick={() => setInputMode('scan')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                inputMode === 'scan'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>명세서 스캔</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setEntryModalOpen(false)}
            aria-label="사입 등록 모달 닫기"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          </div>
        </div>

        {inputMode === 'manual' ? (
          <form onSubmit={handleManualSubmit} className="p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  사입 날짜
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  거래처 (선택)
                </label>
                <ImeTextInput
                  value={supplier}
                  onChangeValue={setSupplier}
                  placeholder="예: 해피토이 도매"
                  ariaLabel="거래처"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  제품명
                </label>
                <ImeTextInput
                  value={productName}
                  onChangeValue={(val) => {
                    setProductName(val);
                    const matched = products.find(
                      (p) => p.productName.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (matched?.isLockerPool) {
                      setIsLockerPool(true);
                    }
                    if (!unitPrice && matched && matched.latestUnitPrice > 0) {
                      const suggested =
                        manualVatMode === 'included'
                          ? matched.latestUnitPrice
                          : Math.round(matched.latestUnitPrice / 1.1);
                      setUnitPrice(String(suggested));
                    }
                  }}
                  onSelectSuggestion={(item) => {
                    setProductName(item);
                    const matched = products.find(
                      (p) => p.productName.toLowerCase() === item.trim().toLowerCase()
                    );
                    setIsLockerPool(Boolean(matched?.isLockerPool));
                    if (!unitPrice && matched && matched.latestUnitPrice > 0) {
                      const suggested =
                        manualVatMode === 'included'
                          ? matched.latestUnitPrice
                          : Math.round(matched.latestUnitPrice / 1.1);
                      setUnitPrice(String(suggested));
                    }
                  }}
                  suggestions={knownProducts}
                  placeholder="예: 산리오 시나모롤 키링"
                  required
                  ariaLabel="사입 제품명"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  수량 (개)
                </label>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  required
                  className="w-full px-2.5 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="lg:col-span-4">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    단가 (원)
                  </label>
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => setManualVatMode('excluded')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        manualVatMode === 'excluded'
                          ? 'bg-white text-blue-700 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      부가세 별도 (+10%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualVatMode('included')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        manualVatMode === 'included'
                          ? 'bg-white text-emerald-700 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      부가세 포함
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder={manualVatMode === 'excluded' ? '공급가 단가 예: 2522' : 'VAT포함 단가 예: 2800'}
                  required
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                <div className="w-56">
                  <ImeTextInput
                    value={memo}
                    onChangeValue={setMemo}
                    placeholder="메모 (선택 사항)"
                    ariaLabel="사입 메모"
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-pink-200 bg-pink-50/70 text-xs text-pink-900 cursor-pointer select-none hover:bg-pink-50 transition-colors">
                  <input
                    type="checkbox"
                    checked={isLockerPool}
                    onChange={(e) => setIsLockerPool(e.target.checked)}
                    className="rounded border-pink-300 text-pink-600 focus:ring-pink-500 cursor-pointer"
                  />
                  <span className="font-semibold">관물대 공용 품목</span>
                  <span className="text-[11px] text-pink-700/90">
                    (가중평균 실단가 자동 적용)
                  </span>
                </label>
                <div className="flex flex-col gap-1">
                  <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-800 cursor-pointer select-none hover:bg-slate-100 transition-colors w-fit">
                    <input
                      type="checkbox"
                      checked={isOpeningStock}
                      onChange={(e) => setIsOpeningStock(e.target.checked)}
                      className="rounded border-slate-400 text-slate-700 focus:ring-slate-500 cursor-pointer"
                    />
                    <span className="font-semibold">기초 재고 (도입 전 이월)</span>
                  </label>
                  {isOpeningStock && (
                    <p className="text-[11px] text-slate-500 leading-snug max-w-md">
                      현재 남아있는 수량과 개당 단가만 입력하세요. 재고와 향후 수익 원가에는 정상 반영되며, 당일/월별 사입 지출액에서는 제외됩니다.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
                  <div>
                    산출 총금액(실지출액):{' '}
                    <strong className="text-base font-bold text-rose-700 font-mono-num ml-1">
                      {formatKRW(manualBreakdown.totalAmount)}
                    </strong>
                    <span className="ml-1.5 text-[11px] text-slate-500 font-mono-num">
                      (공급가 {formatKRW(manualBreakdown.supplyAmount)} + VAT{' '}
                      {formatKRW(manualBreakdown.vatAmount)})
                    </span>
                  </div>
                  <div>
                    VAT 포함 개당 실단가:{' '}
                    <strong className="text-sm font-bold text-slate-900 font-mono-num ml-1">
                      {formatKRW(manualBreakdown.effectiveUnitPrice)}
                    </strong>
                    <span className="ml-1.5 text-[11px] text-slate-500 font-mono-num">
                      (공급가 {formatKRW(manualBreakdown.perUnitSupply)} + VAT{' '}
                      {formatKRW(manualBreakdown.perUnitVat)})
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>사입 등록 · 공용 창고 입고</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5 space-y-5">
            {/* Invoice Capture & Upload Controls */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="border border-dashed border-slate-300 rounded-xl p-5 bg-slate-50 text-center">
                  {previewUrl ? (
                    <div className="space-y-3">
                      <img
                        src={previewUrl}
                        alt="업로드된 거래명세서 미리보기"
                        referrerPolicy="no-referrer"
                        className="max-h-64 mx-auto rounded-lg border border-slate-200 object-contain bg-white"
                      />
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewUrl('');
                            setScannedItems([]);
                            setHasScanned(false);
                            setScanError('');
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                        >
                          이미지 교체
                        </button>
                        <button
                          type="button"
                          disabled={isScanning}
                          onClick={analyzeInvoiceWithAI}
                          className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>
                            {isScanning
                              ? `명세서 분석 중... (${scanElapsedSec}초)`
                              : '명세서 AI 분석 실행'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="py-4 space-y-3">
                      <p className="text-sm font-semibold text-slate-800">
                        거래명세서 사진을 촬영하거나 업로드하세요
                      </p>
                      <p className="text-xs text-slate-500">
                        품목명, 수량, 단가, 거래처를 자동으로 인식하여 표로 정리합니다.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={openLiveCamera}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>카메라 촬영</span>
                        </button>

                        <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>파일 / 사진 선택</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) loadImageFile(f);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {scanError && (
                  <div className="flex items-start gap-2 p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{scanError}</span>
                  </div>
                )}
              </div>

              {/* Scanned Items Review Table */}
              <div className="lg:col-span-7 border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-semibold text-slate-800">
                      명세서 추출 결과 검색 · 검토 및 수정
                    </span>
                    {hasScanned && (
                      <span className="ml-2 text-[11px] text-slate-500">
                        잘못 분석된 제품명·수량·단가를 직접 수정할 수 있습니다
                      </span>
                    )}
                  </div>
                  {hasScanned && (
                    <div className="flex items-center gap-2">
                      <div className="relative w-36">
                        <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                        <ImeTextInput
                          value={scannedSearch}
                          onChangeValue={setScannedSearch}
                          placeholder="추출 품목 검색..."
                          ariaLabel="추출 품목 검색"
                          className="w-full pl-7 pr-2.5 py-1 text-[11px] bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setScannedItems((prev) => [
                            ...prev,
                            { productName: '', quantity: 10, unitPrice: null, totalPrice: null },
                          ])
                        }
                        className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap cursor-pointer"
                      >
                        + 행 추가
                      </button>
                    </div>
                  )}
                </div>

                {isScanning ? (
                  <div className="p-6 space-y-3">
                    <p className="text-xs font-medium text-blue-700">
                      명세서 품목·수량·단가를 빠르게 인식하고 있습니다... ({scanElapsedSec}초 경과)
                    </p>
                    <div className="h-4 bg-slate-100 rounded animate-pulse w-1/3" />
                    <div className="h-8 bg-slate-100 rounded animate-pulse w-full" />
                    <div className="h-8 bg-slate-100 rounded animate-pulse w-full" />
                    <div className="h-8 bg-slate-100 rounded animate-pulse w-4/5" />
                  </div>
                ) : !hasScanned ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    왼쪽에서 명세서 이미지를 선택하고 &ldquo;명세서 AI 분석 실행&rdquo; 버튼을 누르면 이곳에 품목별 수량과 단가가 표시됩니다.
                  </div>
                ) : (
                  <div className="p-4 space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          인식된 거래처
                        </label>
                        <ImeTextInput
                          value={scannedSupplier}
                          onChangeValue={setScannedSupplier}
                          placeholder="거래처명"
                          ariaLabel="인식된 거래처"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          사입 날짜
                        </label>
                        <input
                          type="date"
                          value={scannedDate}
                          onChange={(e) => setScannedDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>
                    </div>

                    {/* VAT Bulk Mode & Document Total Verification Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-md">
                        <button
                          type="button"
                          onClick={() => applyBulkVatModeToScanned('excluded')}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            bulkVatMode === 'excluded'
                              ? 'bg-blue-600 text-white font-semibold'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          전체 부가세 별도(+10%) 적용
                        </button>
                        <button
                          type="button"
                          onClick={() => applyBulkVatModeToScanned('included')}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                            bulkVatMode === 'included'
                              ? 'bg-emerald-600 text-white font-semibold'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          전체 부가세 포함 적용
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {scannedTaxMode !== 'unknown' && (
                          <span className="text-slate-500">
                            인식 기준:{' '}
                            <strong className="text-slate-700">
                              {scannedTaxMode === 'vat-excluded'
                                ? '부가세 별도 명세서'
                                : '부가세 포함 명세서'}
                            </strong>
                          </span>
                        )}
                        {scannedStatedTotal !== null && scannedStatedTotal > 0 ? (
                          (() => {
                            const diff = Math.abs(scannedTotals.totalSum - scannedStatedTotal);
                            const isMatch = diff <= 10;
                            return (
                              <span
                                className={`px-2 py-0.5 font-medium rounded border font-mono-num ${
                                  isMatch
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                {isMatch
                                  ? `명세서 하단 총액(${formatKRW(scannedStatedTotal)}) 일치`
                                  : `하단 총액(${formatKRW(scannedStatedTotal)})과 차액 ${formatKRW(diff)} 확인`}
                              </span>
                            );
                          })()
                        ) : (
                          <span className="px-2 py-0.5 text-slate-500 bg-white border border-slate-200 rounded">
                            하단 총액 미인식 (품목 합계 기준)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="overflow-visible border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 px-2.5 text-left font-medium">제품명 (수정 가능)</th>
                            <th className="py-2 px-2 text-right font-medium w-16">수량</th>
                            <th className="py-2 px-2 text-right font-medium w-28">
                              실단가 (VAT포함)
                            </th>
                            <th className="py-2 px-2 text-right font-medium w-28">
                              공급가 / VAT
                            </th>
                            <th className="py-2 px-2 text-right font-medium w-28">
                              총금액 (실지출)
                            </th>
                            <th className="py-2 px-2 w-8"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredScannedRows.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-6 text-center text-slate-400">
                                {scannedItems.length === 0
                                  ? '추출된 상품 행이 없습니다. 상단 "+ 행 추가" 버튼으로 직접 입력할 수 있습니다.'
                                  : '검색 조건과 일치하는 추출 품목이 없습니다.'}
                              </td>
                            </tr>
                          ) : (
                            filteredScannedRows.map(({ item, idx }) => {
                              const qtyDisplay =
                                scannedQtyDrafts[idx] !== undefined
                                  ? scannedQtyDrafts[idx]
                                  : String(item.quantity);
                              const priceDisplay =
                                scannedPriceDrafts[idx] !== undefined
                                  ? scannedPriceDrafts[idx]
                                  : item.unitPrice !== null
                                    ? String(item.unitPrice)
                                    : '';
                              const computedTotal =
                                item.totalPrice !== null
                                  ? item.totalPrice
                                  : item.unitPrice !== null
                                    ? item.quantity * item.unitPrice
                                    : null;
                              const totalDisplay =
                                scannedTotalDrafts[idx] !== undefined
                                  ? scannedTotalDrafts[idx]
                                  : computedTotal !== null
                                    ? String(computedTotal)
                                    : '';

                              const rowTotalNum = computedTotal ?? 0;
                              const rowSupply =
                                item.supplyAmount !== undefined && item.supplyAmount !== null
                                  ? item.supplyAmount
                                  : Math.round(rowTotalNum / 1.1);
                              const rowVat =
                                item.vatAmount !== undefined && item.vatAmount !== null
                                  ? item.vatAmount
                                  : Math.max(0, rowTotalNum - rowSupply);
                              const unitVal = item.unitPrice ?? 0;
                              const perUnitSupply =
                                item.quantity > 0
                                  ? Math.round(rowSupply / item.quantity)
                                  : Math.round(unitVal / 1.1);
                              const perUnitVat = Math.max(0, unitVal - perUnitSupply);

                              return (
                                <tr key={idx}>
                                  <td className="p-1.5 align-top">
                                    <ImeTextInput
                                      value={item.productName}
                                      onChangeValue={(val) =>
                                        updateScannedRow(idx, { productName: val })
                                      }
                                      suggestions={knownProducts}
                                      placeholder="제품명 수정..."
                                      ariaLabel="스캔 품목명"
                                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                  </td>
                                  <td className="p-1.5 align-top">
                                    <input
                                      type="number"
                                      min={0}
                                      value={qtyDisplay}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        setScannedQtyDrafts((prev) => ({ ...prev, [idx]: raw }));
                                        if (raw !== '') {
                                          updateScannedRow(
                                            idx,
                                            {
                                              quantity: Math.max(0, Math.round(Number(raw) || 0)),
                                            },
                                            'quantity'
                                          );
                                        }
                                      }}
                                      onBlur={() => {
                                        setScannedQtyDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[idx];
                                          return next;
                                        });
                                      }}
                                      aria-label="추출 수량 수정"
                                      className="w-full px-2 py-1.5 text-right font-mono-num bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                  </td>
                                  <td className="p-1.5 align-top">
                                    <input
                                      type="number"
                                      min={0}
                                      step={10}
                                      value={priceDisplay}
                                      placeholder="미입력"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        setScannedPriceDrafts((prev) => ({ ...prev, [idx]: raw }));
                                        if (raw === '') {
                                          updateScannedRow(idx, { unitPrice: null }, 'unitPrice');
                                        } else {
                                          updateScannedRow(
                                            idx,
                                            {
                                              unitPrice: Math.max(0, Math.round(Number(raw) || 0)),
                                            },
                                            'unitPrice'
                                          );
                                        }
                                      }}
                                      onBlur={() => {
                                        setScannedPriceDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[idx];
                                          return next;
                                        });
                                      }}
                                      aria-label="추출 실단가 수정"
                                      className="w-full px-2 py-1.5 text-right font-mono-num bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                    {unitVal > 0 && (
                                      <p className="mt-0.5 text-[10px] text-right text-slate-400 font-mono-num leading-tight">
                                        공급 {formatKRW(perUnitSupply)} + VAT {formatKRW(perUnitVat)}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-1.5 align-top text-right font-mono-num text-[11px] text-slate-600">
                                    <div>{formatKRW(rowSupply)}</div>
                                    <div className="text-[10px] text-slate-400">
                                      VAT {formatKRW(rowVat)}
                                    </div>
                                  </td>
                                  <td className="p-1.5 align-top">
                                    <input
                                      type="number"
                                      min={0}
                                      step={10}
                                      value={totalDisplay}
                                      placeholder="미입력"
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        setScannedTotalDrafts((prev) => ({ ...prev, [idx]: raw }));
                                        if (raw === '') {
                                          updateScannedRow(idx, { totalPrice: null }, 'totalPrice');
                                        } else {
                                          updateScannedRow(
                                            idx,
                                            {
                                              totalPrice: Math.max(0, Math.round(Number(raw) || 0)),
                                            },
                                            'totalPrice'
                                          );
                                        }
                                      }}
                                      onBlur={() => {
                                        setScannedTotalDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[idx];
                                          return next;
                                        });
                                      }}
                                      aria-label="추출 총금액 수정"
                                      className="w-full px-2 py-1.5 text-right font-mono-num font-semibold text-slate-900 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                    />
                                  </td>
                                  <td className="p-1.5 text-center align-top">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveScannedRow(idx)}
                                      aria-label="추출 행 삭제"
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <div className="text-xs text-slate-600 space-y-0.5">
                        <div>
                          실지출 합계 ({scannedItems.length}건 · VAT포함):{' '}
                          <strong className="text-sm font-bold text-rose-700 font-mono-num">
                            {formatKRW(scannedTotals.totalSum)}
                          </strong>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono-num">
                          공급가액 {formatKRW(scannedTotals.supplySum)} + 부가세(VAT){' '}
                          {formatKRW(scannedTotals.vatSum)}
                          {scannedStatedSupply !== null && scannedStatedVat !== null && (
                            <span className="ml-2 text-slate-400">
                              (명세서 표기: 공급가 {formatKRW(scannedStatedSupply)} + VAT{' '}
                              {formatKRW(scannedStatedVat)})
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleConfirmScanned}
                        disabled={scannedItems.length === 0}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>일괄 사입 등록</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
      </div>
      )}

      {/* Product Dual Stock Table (Warehouse vs Per-Store Machine Stock vs Combined) */}
      {activeSectionTab === 'stock' && (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                제품별 보관 재고 · 기계 투입 재고 현황 ({filteredProducts.length}종)
              </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              보관 재고(누적 사입 - 전 매장 순투입), 누적 배출, 각 매장별 기계내재고, 총 합계 재고(= 누적 사입 - 누적 배출)를 일치시켜 표시합니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {selectedProducts.size > 0 && (
              <div className="inline-flex items-center gap-2 px-3 py-1 bg-slate-100 border border-slate-200 rounded-lg">
                <span className="text-xs font-semibold text-slate-800 font-mono-num">
                  {selectedProducts.size}개 선택됨
                </span>
                <button
                  type="button"
                  onClick={openEditModalForSelected}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-md cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                  <span>수정</span>
                </button>
                {confirmDeleteSelected ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleConfirmDeleteSelected}
                      className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md cursor-pointer"
                    >
                      삭제 확인
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSelected(false)}
                      className="px-2 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteSelected(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-md cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>삭제</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onRecalculateInventoryFromLogs}
              title="전 매장의 일일 입출고 로그를 기준으로 모든 기계 슬롯의 현재 잔여 재고를 다시 계산해 동기화합니다."
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
              <span>로그 기준 재고 재계산</span>
            </button>

            <div className="relative w-44">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              <ImeTextInput
                value={stockSearch}
                onChangeValue={setStockSearch}
                placeholder="제품명 검색..."
                ariaLabel="재고 제품명 검색"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto flex-nowrap max-w-full">
            {(
              [
                { id: 'all', label: '전체' },
                {
                  id: 'low-warehouse',
                  label: `창고 부족(${LOW_WAREHOUSE_STOCK_THRESHOLD}개 미만 · ${lowWarehouseCount})`,
                },
                {
                  id: 'negative-warehouse',
                  label: `마이너스 재고(${negativeWarehouseCount})`,
                },
                { id: 'in-machine', label: '기계 투입 중' },
                { id: 'locker-pool', label: '관물대 공용' },
              ] as const
            ).map((f) => {
              const isNeg = f.id === 'negative-warehouse';
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStockFilter(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    stockFilter === f.id
                      ? isNeg
                        ? 'bg-rose-600 text-white shadow-xs font-semibold'
                        : 'bg-white text-slate-900 shadow-xs font-semibold'
                      : isNeg && negativeWarehouseCount > 0
                        ? 'text-rose-700 font-semibold hover:bg-rose-50'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile/Tablet Card List (< 768px) */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredProducts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              조건에 해당하는 재고 품목이 없습니다.
            </div>
          ) : (
            filteredProducts.map((p) => {
              const isChecked = selectedProducts.has(p.productName);
              const unitVatInc = Math.round(p.latestUnitPrice || 0);
              const warehouseAlert = getWarehouseStockAlert(p.warehouseQty);
              const allLocations = stores.flatMap((st) => {
                const storeStock = p.machineQtyByStore[st.id];
                if (!storeStock || storeStock.qty <= 0) return [];
                return (storeStock.locations ?? []).map((loc) => ({
                  key: `${st.id}-${loc.label}`,
                  label: loc.label,
                }));
              });
              const visibleLocs = allLocations.slice(0, 4);
              const extraLocCount = Math.max(0, allLocations.length - visibleLocs.length);
              return (
                <div
                  key={p.productName}
                  className={`px-3.5 py-3 space-y-2 ${isChecked ? 'bg-blue-50/40' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectProduct(p.productName)}
                        aria-label={`${p.productName} 선택`}
                        className="mt-0.5 rounded border-slate-300 text-blue-600 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 break-words leading-snug">
                          {p.productName}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {p.isLockerPool && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                              관물대 공용
                            </span>
                          )}
                          {visibleLocs.map((loc) => (
                            <span
                              key={loc.key}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200/80 text-[10px] font-semibold leading-none whitespace-nowrap"
                            >
                              {loc.label}
                            </span>
                          ))}
                          {extraLocCount > 0 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium leading-none whitespace-nowrap">
                              외 {extraLocCount}곳
                            </span>
                          )}
                          {warehouseAlert.label && (
                            <span
                              className={`text-[10px] font-semibold whitespace-nowrap ${
                                warehouseAlert.status === 'empty' ||
                                warehouseAlert.status === 'negative'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {warehouseAlert.label}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono-num leading-tight">
                      <div className="text-[11px] text-slate-500 font-sans">
                        보관{' '}
                        <strong
                          className={`font-mono-num text-sm ${
                            p.warehouseQty < 0 ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {formatNumber(p.warehouseQty)}개
                        </strong>
                      </div>
                      <div className="text-[11px] text-slate-500 font-sans mt-0.5">
                        합계{' '}
                        <strong
                          className={`font-mono-num text-xs ${
                            p.combinedQty < 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatNumber(p.combinedQty)}개
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="pl-6 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-500 font-mono-num">
                    <span>
                      실단가 {formatKRW(unitVatInc)} · 사입 {formatNumber(p.totalPurchasedQty)} / 배출{' '}
                      <span className="text-rose-600">{formatNumber(p.totalDispensedQty)}</span>
                    </span>
                    <span className="text-blue-700 font-sans">
                      {stores
                        .map(
                          (st) =>
                            `${st.name} ${formatNumber(p.machineQtyByStore[st.id]?.qty ?? 0)}`
                        )
                        .join(' · ')}
                    </span>
                  </div>

                  {p.warehouseQty < 0 && (
                    <div className="pl-6 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handlePrefillShortagePurchase(p)}
                        className="px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        + 사입 보충
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenAdjustModal(p)}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        재고 보정
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table (>= 768px) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 pl-4 pr-2 w-10 text-center font-medium">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    aria-label="전체 제품 선택"
                    className="rounded border-slate-300 text-blue-600 cursor-pointer"
                  />
                </th>
                <th className="py-2.5 px-3 text-left font-medium">제품명</th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  실단가 (VAT포함)
                </th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  누적 사입
                </th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  누적 배출
                </th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  보관 재고 (공용 창고)
                </th>
                {stores.map((st) => (
                  <th
                    key={st.id}
                    className="py-2.5 px-3 text-right font-medium whitespace-nowrap"
                  >
                    기계내재고({st.name})
                  </th>
                ))}
                <th className="py-2.5 px-4 text-right font-medium whitespace-nowrap">
                  총 합계 재고
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7 + stores.length} className="py-10 text-center text-slate-500">
                    조건에 해당하는 재고 품목이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const isChecked = selectedProducts.has(p.productName);
                  const unitVatInc = Math.round(p.latestUnitPrice || 0);
                  const unitSupply = Math.round(unitVatInc / 1.1);
                  const unitVat = Math.max(0, unitVatInc - unitSupply);
                  const warehouseAlert = getWarehouseStockAlert(p.warehouseQty);
                  return (
                    <tr
                      key={p.productName}
                      className={`hover:bg-slate-50/70 ${isChecked ? 'bg-blue-50/40' : ''}`}
                    >
                      <td className="py-2.5 pl-4 pr-2 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectProduct(p.productName)}
                          aria-label={`${p.productName} 선택`}
                          className="rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <span>{p.productName}</span>
                          {p.isLockerPool && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                              관물대 공용
                            </span>
                          )}
                          {warehouseAlert.label && (
                            <span
                              className={`text-[11px] font-medium whitespace-nowrap ${
                                warehouseAlert.status === 'empty'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {warehouseAlert.label}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                        <span className="font-medium text-slate-900">
                          {formatKRW(unitVatInc)}
                        </span>
                        {unitVatInc > 0 && (
                          <span className="block text-[10px] text-slate-400">
                            {p.isLockerPool ? '가중평균 · ' : ''}(공급가 {formatKRW(unitSupply)} + VAT {formatKRW(unitVat)})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                        {formatNumber(p.totalPurchasedQty)}개
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-rose-700 whitespace-nowrap">
                        {formatNumber(p.totalDispensedQty)}개
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num whitespace-nowrap">
                        <span
                          className={`${
                            p.warehouseQty < 0
                              ? 'font-bold text-rose-600'
                              : 'font-semibold text-slate-900'
                          }`}
                        >
                          {formatNumber(p.warehouseQty)}개
                        </span>
                        <span className="block text-[11px] text-slate-500">
                          {formatKRW(p.warehouseAmount)}
                        </span>
                        {p.warehouseQty < 0 && (
                          <div className="mt-1 flex items-center justify-end gap-1 font-sans">
                            <button
                              type="button"
                              onClick={() => handlePrefillShortagePurchase(p)}
                              className="px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                            >
                              + 사입 보충
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenAdjustModal(p)}
                              className="px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded transition-colors cursor-pointer whitespace-nowrap"
                            >
                              재고 보정
                            </button>
                          </div>
                        )}
                      </td>
                      {stores.map((st) => {
                        const storeStock = p.machineQtyByStore[st.id] ?? {
                          qty: 0,
                          amount: 0,
                          locations: [],
                        };
                        const locations =
                          storeStock.qty > 0 ? (storeStock.locations ?? []) : [];
                        const visibleLocations = locations.slice(0, 2);
                        const hiddenCount = Math.max(
                          0,
                          locations.length - visibleLocations.length
                        );
                        const locationTooltip =
                          locations.length > 0
                            ? `${st.name} 투입 위치 (${locations.length}곳): ${locations
                                .map((loc) => `${loc.label}(${formatNumber(loc.qty)}개)`)
                                .join(', ')}`
                            : undefined;
                        return (
                          <td
                            key={st.id}
                            className="py-2.5 px-3 text-right font-mono-num whitespace-nowrap"
                          >
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <span
                                className={`font-semibold ${
                                  storeStock.qty < 0
                                    ? 'text-rose-700'
                                    : storeStock.qty > 0
                                      ? 'text-blue-700'
                                      : 'text-slate-400'
                                }`}
                              >
                                {formatNumber(storeStock.qty)}개
                              </span>
                              {locations.length > 0 && (
                                <span
                                  title={locationTooltip}
                                  className="inline-flex items-center gap-0.5 cursor-help"
                                >
                                  {visibleLocations.map((loc) => (
                                    <span
                                      key={loc.label}
                                      className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200/80 text-[10px] font-semibold leading-none"
                                    >
                                      {loc.label}
                                    </span>
                                  ))}
                                  {hiddenCount > 0 && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-medium leading-none">
                                      외 {hiddenCount}곳
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>
                            <span className="block text-[11px] text-slate-500 mt-0.5">
                              {formatKRW(storeStock.amount)}
                            </span>
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-4 text-right font-mono-num whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            p.combinedQty < 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatNumber(p.combinedQty)}개
                        </span>
                        <span className="block text-[11px] font-semibold text-emerald-700">
                          {formatKRW(p.combinedAmount)}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {filteredProducts.length > 0 && (
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                <tr>
                  <td colSpan={3} className="py-3 px-4 text-slate-700">
                    합계 ({filteredProducts.length}종)
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                    {formatNumber(filteredProductTotals.purchasedQty)}개
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-rose-700 whitespace-nowrap">
                    {formatNumber(filteredProductTotals.dispensedQty)}개
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num whitespace-nowrap">
                    <span className="text-slate-900">
                      {formatNumber(filteredProductTotals.warehouseQty)}개
                    </span>
                    <span className="block text-[11px] font-normal text-slate-500">
                      {formatKRW(filteredProductTotals.warehouseAmount)}
                    </span>
                  </td>
                  {stores.map((st) => (
                    <td
                      key={st.id}
                      className="py-3 px-3 text-right font-mono-num whitespace-nowrap"
                    >
                      <span className="text-blue-700">
                        {formatNumber(filteredProductTotals.byStore[st.id] ?? 0)}개
                      </span>
                      <span className="block text-[11px] font-normal text-slate-500">
                        {formatKRW(filteredProductTotals.amountByStore[st.id] ?? 0)}
                      </span>
                    </td>
                  ))}
                  <td className="py-3 px-4 text-right font-mono-num whitespace-nowrap">
                    <span className="font-bold text-emerald-700">
                      {formatNumber(filteredProductTotals.combinedQty)}개
                    </span>
                    <span className="block text-[11px] font-semibold text-emerald-700">
                      {formatKRW(filteredProductTotals.combinedAmount)}
                    </span>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      )}

      {/* Purchase History Table (Grouped by Date + Supplier) */}
      {activeSectionTab === 'history' && (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              사입 내역서 ({purchaseHistoryGroups.length}그룹 · 총 {purchaseHistory.length}건)
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              사입일 + 거래처 단위로 묶어 표시합니다. 그룹을 클릭하면 개별 품목 수정(제품명·날짜)·삭제가 펼쳐집니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {purchaseHistoryGroups.length > 0 && (
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={expandAllHistoryGroups}
                  className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  전체 펼치기
                </button>
                <button
                  type="button"
                  onClick={collapseAllHistoryGroups}
                  className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  전체 접기
                </button>
              </div>
            )}
            <input
              type="date"
              value={focusedDate}
              onChange={(e) => onChangeFocusedDate(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono-num bg-slate-50 border border-slate-200 rounded-lg"
            />
            {focusedDate && (
              <button
                type="button"
                onClick={onClearFocusedDate}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                전체 날짜
              </button>
            )}
          </div>
        </div>

        {/* Mobile/Tablet Grouped Card List (< 768px) */}
        <div className="md:hidden divide-y divide-slate-200">
          {purchaseHistoryGroups.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              해당 조건의 사입 내역이 없습니다.
            </div>
          ) : (
            purchaseHistoryGroups.map((group) => {
              const isExpanded = expandedHistoryGroups.has(group.key);
              const firstName =
                group.distinctProductNames[0] ||
                group.items[0]?.record.productName ||
                '-';
              const extraSpecies = Math.max(0, group.distinctProductNames.length - 1);
              const sourceLabel =
                group.hasScan && group.hasManual
                  ? `혼합(${group.items.length}건)`
                  : group.hasScan
                    ? '명세서 스캔'
                    : '직접 입력';

              return (
                <div key={group.key}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleHistoryGroup(group.key)}
                    className={`w-full px-3.5 py-3 text-left transition-colors cursor-pointer ${
                      isExpanded ? 'bg-blue-50/55' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono-num font-semibold text-slate-700 shrink-0">
                          {group.date}
                        </span>
                        <span>·</span>
                        <span
                          className={`truncate ${
                            group.isUnspecifiedSupplier
                              ? 'text-slate-400'
                              : 'text-slate-700 font-medium'
                          }`}
                        >
                          {group.supplier}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 shrink-0 text-slate-500">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 whitespace-nowrap">
                          {sourceLabel}
                        </span>
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-blue-600" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-semibold text-slate-900 break-words leading-snug">
                        {firstName}
                      </p>
                      {extraSpecies > 0 && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                          외 {extraSpecies}종
                        </span>
                      )}
                      {group.hasOpeningStock && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                          {group.allOpeningStock ? '기초 제외' : '기초 포함'}
                        </span>
                      )}
                      {group.hasLockerPool && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                          공용
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-xs font-mono-num">
                      <span className="text-slate-600">
                        {group.items.length}건 · 총{' '}
                        <strong className="text-slate-900">
                          {formatNumber(group.totalQty)}개
                        </strong>
                      </span>
                      <div className="text-right">
                        <strong
                          className={`text-sm font-bold ${
                            group.allOpeningStock ? 'text-slate-500' : 'text-rose-700'
                          }`}
                        >
                          {formatKRW(
                            group.allOpeningStock
                              ? group.totalAmount
                              : group.actualSpendAmount
                          )}
                        </strong>
                        {!group.allOpeningStock && group.hasOpeningStock && (
                          <span className="block text-[10px] font-sans text-slate-400">
                            기초 제외 실지출
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="bg-slate-50/80 border-t border-slate-200/80 px-3 py-2.5 space-y-2">
                      {group.items.map(({ record: p, resolved }) => (
                        <div
                          key={p.id}
                          className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-xs font-semibold text-slate-900 break-words">
                                  {p.productName}
                                </span>
                                {p.isOpeningStock && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                    기초
                                  </span>
                                )}
                                {p.isLockerPool && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-pink-50 text-pink-700 border border-pink-200">
                                    공용
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                {p.source === 'invoice-scan' ? '명세서 스캔' : '직접 입력'} ·{' '}
                                공급가 {formatKRW(resolved.supplyAmount)} + VAT{' '}
                                {formatKRW(resolved.vatAmount)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                            <div className="text-xs font-mono-num text-slate-600">
                              <span>
                                {formatNumber(resolved.quantity)}개 × {formatKRW(resolved.unitPrice)} ={' '}
                              </span>
                              <strong
                                className={`font-bold ${
                                  p.isOpeningStock ? 'text-slate-500' : 'text-rose-700'
                                }`}
                              >
                                {formatKRW(resolved.totalAmount)}
                              </strong>
                            </div>
                            <div className="inline-flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditPurchaseDateModal(p, 'name')}
                                aria-label="제품명 수정"
                                title="제품명 수정"
                                className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer whitespace-nowrap"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>제품명</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditPurchaseDateModal(p, 'date')}
                                aria-label="사입 날짜 수정"
                                title="입고 날짜 수정"
                                className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeletePurchase(p.id)}
                                aria-label="사입 내역 삭제"
                                title="사입 내역 삭제"
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}

                      <div className="px-2.5 py-1.5 bg-slate-100 border border-slate-200/80 rounded-lg flex items-center justify-between text-[11px] font-mono-num">
                        <span className="font-sans font-semibold text-slate-700">
                          소계 ({group.items.length}건 · {formatNumber(group.totalQty)}개)
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatKRW(
                            group.allOpeningStock
                              ? group.totalAmount
                              : group.actualSpendAmount
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Grouped Accordion Table (>= 768px) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 px-4 text-left font-medium">사입일</th>
                <th className="py-2.5 px-3 text-left font-medium">거래처</th>
                <th className="py-2.5 px-3 text-left font-medium">제품명</th>
                <th className="py-2.5 px-3 text-left font-medium whitespace-nowrap">입력방식</th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">수량</th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  실단가 (VAT포함)
                </th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">공급가액</th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">
                  부가세 (VAT)
                </th>
                <th className="py-2.5 px-4 text-right font-medium whitespace-nowrap">
                  총금액 (실지출)
                </th>
                <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchaseHistoryGroups.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    해당 조건의 사입 내역이 없습니다.
                  </td>
                </tr>
              ) : (
                purchaseHistoryGroups.map((group) => {
                  const isExpanded = expandedHistoryGroups.has(group.key);
                  const firstName =
                    group.distinctProductNames[0] ||
                    group.items[0]?.record.productName ||
                    '-';
                  const extraSpecies = Math.max(0, group.distinctProductNames.length - 1);
                  const sourceLabel =
                    group.hasScan && group.hasManual
                      ? `혼합(${group.items.length}건)`
                      : group.hasScan
                        ? '명세서 스캔'
                        : '직접 입력';

                  return (
                    <React.Fragment key={group.key}>
                      {/* Collapsed / Group Header Row */}
                      <tr
                        onClick={() => toggleHistoryGroup(group.key)}
                        className={`cursor-pointer transition-colors ${
                          isExpanded
                            ? 'bg-blue-50/70 hover:bg-blue-50'
                            : 'hover:bg-slate-50/90'
                        }`}
                      >
                        <td className="py-2.5 px-4 font-mono-num font-semibold text-slate-700 whitespace-nowrap">
                          {group.date}
                        </td>
                        <td
                          className={`py-2.5 px-3 whitespace-nowrap ${
                            group.isUnspecifiedSupplier
                              ? 'text-slate-400'
                              : isExpanded
                                ? 'text-blue-800 font-semibold'
                                : 'text-slate-800 font-medium'
                          }`}
                        >
                          {group.supplier}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span>{firstName}</span>
                            {extraSpecies > 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                                외 {extraSpecies}종
                              </span>
                            )}
                            {group.items.length > 1 && extraSpecies === 0 && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                                {group.items.length}건
                              </span>
                            )}
                            {group.hasOpeningStock && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                                {group.allOpeningStock ? '기초 제외' : '기초 포함'}
                              </span>
                            )}
                            {group.hasLockerPool && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                                공용
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap ${
                              group.hasScan && group.hasManual
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : group.hasScan
                                  ? 'bg-blue-50/70 text-blue-700 border-blue-200/80'
                                  : 'bg-slate-50 text-slate-600 border-slate-200'
                            }`}
                          >
                            {sourceLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          {formatNumber(group.totalQty)}개
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-400 whitespace-nowrap">
                          -
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                          {formatKRW(group.totalSupply)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-500 whitespace-nowrap">
                          {formatKRW(group.totalVat)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-num whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              group.allOpeningStock ? 'text-slate-500' : 'text-rose-700'
                            }`}
                          >
                            {formatKRW(
                              group.allOpeningStock
                                ? group.totalAmount
                                : group.actualSpendAmount
                            )}
                          </span>
                          {!group.allOpeningStock && group.hasOpeningStock && (
                            <span className="block text-[10px] font-sans text-slate-400">
                              기초 제외 실지출
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? '그룹 접기' : '그룹 펼치기'}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleHistoryGroup(group.key);
                            }}
                            className="inline-flex items-center justify-center w-6 h-6 rounded-md text-slate-500 hover:text-blue-700 hover:bg-blue-100/70 transition-colors cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-blue-600" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </button>
                        </td>
                      </tr>

                      {/* Expanded Individual Items */}
                      {isExpanded &&
                        group.items.map(({ record: p, resolved }) => (
                          <tr
                            key={p.id}
                            className="bg-slate-50/75 hover:bg-slate-100/70 transition-colors"
                          >
                            <td className="py-2 pl-6 pr-3 font-mono-num text-slate-600 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openEditPurchaseDateModal(p, 'date')}
                                title="클릭하여 입고 날짜 수정"
                                className="inline-flex items-center gap-1 hover:text-blue-700 hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                              >
                                <span className="text-slate-300 font-sans">└</span>
                                <span>{p.date}</span>
                                <Calendar className="w-3 h-3 text-slate-400" />
                              </button>
                            </td>
                            <td className="py-2 px-3 text-[11px] text-slate-400 whitespace-nowrap">
                              {p.supplier || '-'}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-900">
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span>{p.productName}</span>
                                {p.isOpeningStock && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                                    기초
                                  </span>
                                )}
                                {p.isLockerPool && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                                    공용
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                              {p.source === 'invoice-scan' ? '명세서 스캔' : '직접 입력'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                              {formatNumber(resolved.quantity)}개
                            </td>
                            <td className="py-2 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                              <span className="font-medium text-slate-900">
                                {formatKRW(resolved.unitPrice)}
                              </span>
                              <span className="block text-[10px] text-slate-400">
                                (공급가 {formatKRW(resolved.perUnitSupply)} + VAT{' '}
                                {formatKRW(resolved.perUnitVat)})
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                              {formatKRW(resolved.supplyAmount)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono-num text-slate-500 whitespace-nowrap">
                              {formatKRW(resolved.vatAmount)}
                            </td>
                            <td
                              className={`py-2 px-4 text-right font-mono-num font-semibold whitespace-nowrap ${
                                p.isOpeningStock ? 'text-slate-500' : 'text-rose-700'
                              }`}
                            >
                              {formatKRW(resolved.totalAmount)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditPurchaseDateModal(p, 'name')}
                                  aria-label="제품명 수정"
                                  title="제품명 수정"
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded cursor-pointer whitespace-nowrap"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>제품명</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditPurchaseDateModal(p, 'date')}
                                  aria-label="사입 날짜 수정"
                                  title="입고 날짜 수정"
                                  className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded cursor-pointer"
                                >
                                  <Calendar className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeletePurchase(p.id)}
                                  aria-label="사입 내역 삭제"
                                  title="사입 내역 삭제"
                                  className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}

                      {/* Expanded Subtotal Row */}
                      {isExpanded && (
                        <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                          <td colSpan={4} className="py-2 pl-6 pr-3">
                            {group.date} · {group.supplier} 소계 ({group.items.length}건)
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num whitespace-nowrap">
                            {formatNumber(group.totalQty)}개
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num text-slate-400 whitespace-nowrap">
                            -
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num whitespace-nowrap">
                            {formatKRW(group.totalSupply)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                            {formatKRW(group.totalVat)}
                          </td>
                          <td
                            className={`py-2 px-4 text-right font-mono-num whitespace-nowrap ${
                              group.allOpeningStock ? 'text-slate-500' : 'text-rose-700'
                            }`}
                          >
                            {formatKRW(
                              group.allOpeningStock
                                ? group.totalAmount
                                : group.actualSpendAmount
                            )}
                          </td>
                          <td className="py-2 px-3" />
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {/* Supplier Monthly & Total Purchase Summary (가나다순) */}
      {activeSectionTab === 'suppliers' && (
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              거래처별 총 사입금액 ({supplierSummaries.rows.length}곳 · 가나다순)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              거래처를 클릭하면 일자별 입고 내역(제품명·수량·금액)과 일자 합계를 펼쳐볼 수 있습니다. (부가세 포함 실지출 기준)
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600" htmlFor="supplier-summary-month">
              누적 월 기준
            </label>
            <input
              id="supplier-summary-month"
              type="month"
              value={supplierSummaryMonth}
              onChange={(e) => setSupplierSummaryMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono-num bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Mobile/Tablet Card List (< 768px) */}
        <div className="md:hidden divide-y divide-slate-100">
          {supplierSummaries.rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              등록된 사입 내역이 없습니다.
            </div>
          ) : (
            supplierSummaries.rows.map((row) => {
              const isExpanded = expandedSuppliers.has(row.supplier);
              const activeScope: 'month' | 'all' = supplierSummaryMonth
                ? supplierDetailScope[row.supplier] ?? (row.monthCount > 0 ? 'month' : 'all')
                : 'all';
              const scopedItems =
                activeScope === 'month' ? row.monthPurchases : row.allPurchases;
              const dateGroups = isExpanded ? groupPurchasesByDate(scopedItems) : [];

              return (
                <div key={row.supplier}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleSupplierExpand(row.supplier)}
                    className={`w-full px-3.5 py-3 text-left transition-colors cursor-pointer ${
                      isExpanded ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-blue-600 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span
                          className={`text-sm font-semibold truncate ${
                            row.isUnspecified
                              ? 'text-slate-500'
                              : isExpanded
                                ? 'text-blue-800'
                                : 'text-slate-900'
                          }`}
                        >
                          {row.supplier}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono-num shrink-0">
                        총 {formatNumber(row.totalCount)}건
                      </span>
                    </div>
                    <div className="mt-1.5 pl-5.5 grid grid-cols-2 gap-2 text-xs font-mono-num">
                      <div>
                        <span className="block text-[10px] font-sans text-slate-500">
                          월 사입 ({supplierSummaryMonth || '전체'})
                        </span>
                        <strong className="text-sm font-bold text-blue-700">
                          {formatKRW(row.monthAmount)}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] font-sans text-slate-500">
                          전체 누적
                        </span>
                        <strong className="text-sm font-bold text-rose-700">
                          {formatKRW(row.totalAmount)}
                        </strong>
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-1 bg-slate-50/70 space-y-2.5">
                      {supplierSummaryMonth && (
                        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setSupplierDetailScope((prev) => ({
                                ...prev,
                                [row.supplier]: 'month',
                              }))
                            }
                            className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                              activeScope === 'month'
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            선택 월
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSupplierDetailScope((prev) => ({
                                ...prev,
                                [row.supplier]: 'all',
                              }))
                            }
                            className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                              activeScope === 'all'
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            전체 누적
                          </button>
                        </div>
                      )}

                      {dateGroups.length === 0 ? (
                        <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-lg py-4 text-center">
                          선택한 월({supplierSummaryMonth})에 등록된 내역이 없습니다.
                        </p>
                      ) : (
                        dateGroups.map((group) => (
                          <div
                            key={group.date}
                            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                          >
                            <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-mono-num">
                              <span className="font-semibold text-slate-800">
                                {group.date}
                              </span>
                              <span className="font-bold text-rose-700">
                                {formatKRW(group.totalAmount)}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-100">
                              {group.items.map(({ record, resolved }) => (
                                <div
                                  key={record.id}
                                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="font-medium text-slate-900 break-words">
                                      {record.productName}
                                    </span>
                                    {record.isOpeningStock && (
                                      <span className="ml-1.5 inline-flex items-center px-1 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                        기초
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-mono-num text-slate-700 shrink-0 whitespace-nowrap">
                                    {formatNumber(resolved.quantity)}개 ·{' '}
                                    <strong className="text-rose-700">
                                      {formatKRW(resolved.totalAmount)}
                                    </strong>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table (>= 768px) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 px-4 text-left font-medium">거래처 (가나다순)</th>
                <th className="py-2.5 px-3 text-right font-medium">월 사입 수량</th>
                <th className="py-2.5 px-3 text-right font-medium">
                  누적 월 사입금액 ({supplierSummaryMonth || '전체'})
                </th>
                <th className="py-2.5 px-3 text-right font-medium">총 사입 수량</th>
                <th className="py-2.5 px-4 text-right font-medium">총 사입금액 (전체)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {supplierSummaries.rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    등록된 사입 내역이 없습니다.
                  </td>
                </tr>
              ) : (
                supplierSummaries.rows.map((row) => {
                  const isExpanded = expandedSuppliers.has(row.supplier);
                  const activeScope: 'month' | 'all' = supplierSummaryMonth
                    ? supplierDetailScope[row.supplier] ?? (row.monthCount > 0 ? 'month' : 'all')
                    : 'all';
                  const scopedItems =
                    activeScope === 'month' ? row.monthPurchases : row.allPurchases;
                  const dateGroups = isExpanded ? groupPurchasesByDate(scopedItems) : [];
                  const scopedQty = activeScope === 'month' ? row.monthQty : row.totalQty;
                  const scopedAmount = activeScope === 'month' ? row.monthAmount : row.totalAmount;

                  return (
                    <React.Fragment key={row.supplier}>
                      <tr
                        onClick={() => toggleSupplierExpand(row.supplier)}
                        className={`cursor-pointer transition-colors ${
                          isExpanded
                            ? 'bg-blue-50/70 hover:bg-blue-50'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSupplierExpand(row.supplier);
                            }}
                            className="inline-flex items-center gap-1.5 text-left cursor-pointer group"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 shrink-0" />
                            )}
                            <span
                              className={`${
                                row.isUnspecified
                                  ? 'text-slate-500'
                                  : isExpanded
                                  ? 'text-blue-700 font-semibold'
                                  : 'text-slate-900 group-hover:text-blue-700'
                              }`}
                            >
                              {row.supplier}
                            </span>
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-600">
                          {formatNumber(row.monthQty)}개
                          {row.monthCount > 0 && (
                            <span className="ml-1 text-[11px] text-slate-400">
                              ({row.monthCount}건)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-blue-700">
                          {formatKRW(row.monthAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-600">
                          {formatNumber(row.totalQty)}개
                          <span className="ml-1 text-[11px] text-slate-400">
                            ({row.totalCount}건)
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-num font-bold text-rose-700">
                          {formatKRW(row.totalAmount)}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={5} className="px-4 py-3.5">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-semibold text-slate-800">
                                    {row.supplier} · 일자별 입고 내역
                                  </span>
                                  <span className="text-slate-400">|</span>
                                  <span className="text-slate-600 font-mono-num">
                                    {dateGroups.length}일 · {scopedItems.length}건 ·{' '}
                                    {formatNumber(scopedQty)}개 ·{' '}
                                    <strong
                                      className={
                                        activeScope === 'month'
                                          ? 'text-blue-700'
                                          : 'text-rose-700'
                                      }
                                    >
                                      {formatKRW(scopedAmount)}
                                    </strong>
                                  </span>
                                </div>

                                {supplierSummaryMonth && (
                                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSupplierDetailScope((prev) => ({
                                          ...prev,
                                          [row.supplier]: 'month',
                                        }))
                                      }
                                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                                        activeScope === 'month'
                                          ? 'bg-blue-600 text-white'
                                          : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      선택 월 ({supplierSummaryMonth})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSupplierDetailScope((prev) => ({
                                          ...prev,
                                          [row.supplier]: 'all',
                                        }))
                                      }
                                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                                        activeScope === 'all'
                                          ? 'bg-slate-800 text-white'
                                          : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      전체 누적 ({row.totalCount}건)
                                    </button>
                                  </div>
                                )}
                              </div>

                              {dateGroups.length === 0 ? (
                                <div className="bg-white border border-slate-200 rounded-lg py-5 text-center text-xs text-slate-500">
                                  선택한 월({supplierSummaryMonth})에 등록된 입고 내역이 없습니다.
                                  {row.totalCount > 0 && ' 우측 상단 [전체 누적]으로 전체 이력을 확인할 수 있습니다.'}
                                </div>
                              ) : (
                                <div className="space-y-3">
                                  {dateGroups.map((group) => (
                                    <div
                                      key={group.date}
                                      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                                    >
                                      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                                        <span className="font-mono-num font-semibold text-slate-800">
                                          {group.date}
                                        </span>
                                        <span className="text-slate-500">
                                          {group.items.length}건
                                        </span>
                                      </div>

                                      <table className="w-full text-xs">
                                        <thead className="bg-slate-50/60 border-b border-slate-200 text-slate-500">
                                          <tr>
                                            <th className="py-2 px-4 text-left font-medium">
                                              제품명
                                            </th>
                                            <th className="py-2 px-3 text-right font-medium">
                                              수량
                                            </th>
                                            <th className="py-2 px-4 text-right font-medium">
                                              금액 (VAT포함 실지출)
                                            </th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {group.items.map(({ record, resolved }) => (
                                            <tr key={record.id} className="hover:bg-slate-50/70">
                                              <td className="py-2 px-4 font-medium text-slate-900">
                                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                                  <span>{record.productName}</span>
                                                  {record.isOpeningStock && (
                                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                                                      기초
                                                    </span>
                                                  )}
                                                </span>
                                                <span className="ml-2 text-[11px] font-normal text-slate-400">
                                                  {record.source === 'invoice-scan'
                                                    ? '명세서 스캔'
                                                    : '직접 입력'}
                                                  {record.memo ? ` · ${record.memo}` : ''}
                                                </span>
                                              </td>
                                              <td className="py-2 px-3 text-right font-mono-num text-slate-700">
                                                {formatNumber(resolved.quantity)}개
                                              </td>
                                              <td className="py-2 px-4 text-right font-mono-num">
                                                <span className="font-semibold text-rose-700">
                                                  {formatKRW(resolved.totalAmount)}
                                                </span>
                                                <span className="block text-[10px] text-slate-400">
                                                  (공급가 {formatKRW(resolved.supplyAmount)} + VAT{' '}
                                                  {formatKRW(resolved.vatAmount)})
                                                </span>
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                        <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                                          <tr>
                                            <td className="py-2.5 px-4 text-slate-700">
                                              {group.date} 일자 합계
                                            </td>
                                            <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                                              {formatNumber(group.totalQty)}개
                                            </td>
                                            <td className="py-2.5 px-4 text-right font-mono-num">
                                              <span className="font-bold text-rose-700">
                                                {formatKRW(group.totalAmount)}
                                              </span>
                                              <span className="block text-[10px] font-normal text-slate-500">
                                                (공급가 {formatKRW(group.totalSupply)} + VAT{' '}
                                                {formatKRW(group.totalVat)})
                                              </span>
                                            </td>
                                          </tr>
                                        </tfoot>
                                      </table>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
            {supplierSummaries.rows.length > 0 && (
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                <tr>
                  <td className="py-3 px-4 text-slate-700">
                    합계 ({supplierSummaries.rows.length}곳)
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-700">
                    {formatNumber(supplierSummaries.grand.monthQty)}개
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-blue-700">
                    {formatKRW(supplierSummaries.grand.monthAmount)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-700">
                    {formatNumber(supplierSummaries.grand.totalQty)}개
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num text-rose-700">
                    {formatKRW(supplierSummaries.grand.totalAmount)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
      )}

      {/* Live Webcam Capture Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">거래명세서 카메라 촬영</h3>
              <button
                type="button"
                onClick={stopCamera}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {cameraError ? (
                <div className="p-6 text-center text-xs text-rose-700 bg-rose-50 rounded-lg">
                  {cameraError}
                </div>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  className="w-full rounded-lg bg-slate-900 aspect-video object-cover"
                />
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={stopCamera}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                취소
              </button>
              {!cameraError && (
                <button
                  type="button"
                  onClick={captureFromWebcam}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>사진 찍기</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Checked Products Edit Modal */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProductEdits}
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full overflow-hidden shadow-xl"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  선택 제품 정보 수정 ({editDrafts.length}건)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  제품명, VAT 포함 실단가, 공용 창고 보관 재고 수량을 수정하면 전체 매장에 반영됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                aria-label="수정 창 닫기"
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 max-h-[60vh] overflow-y-auto clean-scroll">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-2.5 text-left font-medium">제품명</th>
                    <th className="py-2 px-2 text-right font-medium w-32">실단가 (VAT포함)</th>
                    <th className="py-2 px-2 text-right font-medium w-28">공용 창고 (개)</th>
                    <th className="py-2 px-2.5 text-right font-medium w-28">
                      전 매장 기계내재고
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {editDrafts.map((draft, idx) => (
                    <tr key={draft.originalName}>
                      <td className="p-2">
                        <ImeTextInput
                          value={draft.nextName}
                          onChangeValue={(val) =>
                            setEditDrafts((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, nextName: val } : d))
                            )
                          }
                          required
                          ariaLabel={`${draft.originalName} 제품명 수정`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          step={100}
                          value={draft.unitPrice}
                          onChange={(e) =>
                            setEditDrafts((prev) =>
                              prev.map((d, i) =>
                                i === idx ? { ...d, unitPrice: e.target.value } : d
                              )
                            )
                          }
                          aria-label={`${draft.originalName} 단가 수정`}
                          className="w-full px-2.5 py-1.5 text-xs text-right font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          value={draft.warehouseQty}
                          onChange={(e) =>
                            setEditDrafts((prev) =>
                              prev.map((d, i) =>
                                i === idx
                                  ? { ...d, warehouseQty: e.target.value, warehouseEdited: true }
                                  : d
                              )
                            )
                          }
                          aria-label={`${draft.originalName} 창고 재고 수량 수정`}
                          className="w-full px-2.5 py-1.5 text-xs text-right font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </td>
                      <td className="p-2 text-right font-mono-num text-slate-500">
                        {formatNumber(draft.machineQty)}개
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>수정 저장</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Negative Stock Adjustment Modal ([재고 보정]) */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="재고 보정"
        >
          <form
            onSubmit={handleSubmitAdjustModal}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">보관 재고 오차 보정</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {adjustTarget.productName} · 현재 보관 재고{' '}
                  <strong className="font-mono-num text-rose-600">
                    {formatNumber(adjustTarget.currentWarehouseQty)}개
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                aria-label="닫기"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs font-semibold text-slate-700">
                  목표 공용 창고 재고 수량
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    inputMode="numeric"
                    value={adjustQtyInput}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setAdjustQtyInput(e.target.value)}
                    className="w-24 px-3 py-1.5 text-right text-sm font-bold font-mono-num text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <span className="text-xs text-slate-600">개</span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                현재 수량과의 차이(
                <strong className="font-mono-num text-slate-800">
                  {(Math.round(Number(adjustQtyInput) || 0) - adjustTarget.currentWarehouseQty) >= 0
                    ? `+${formatNumber(Math.round(Number(adjustQtyInput) || 0) - adjustTarget.currentWarehouseQty)}`
                    : formatNumber(Math.round(Number(adjustQtyInput) || 0) - adjustTarget.currentWarehouseQty)}
                  개
                </strong>
                )만큼 보정 기록을 남겨 <strong>[로그 기준 재고 재계산]</strong> 시에도 일치하도록 반영합니다. (사입 지출액 통계 제외)
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                보정 적용
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purchase Date Edit Modal */}
      {editingDatePurchase && (() => {
        const resolved = resolvePurchaseAmounts(editingDatePurchase);
        const isOpening = editingDatePurchase.isOpeningStock === true;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-purchase-date-title"
          >
            <form
              onSubmit={handleSubmitEditPurchaseDate}
              className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
                <div>
                  <h3
                    id="edit-purchase-date-title"
                    className="text-sm font-bold text-slate-900"
                  >
                    {editFocusField === 'name'
                      ? '사입 내역 제품명 · 날짜 수정'
                      : '사입 내역 입고 날짜 · 제품명 수정'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    제품명 또는 입고 날짜를 수정하면 사입 내역과 재고 집계가 즉시 갱신됩니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDatePurchase(null);
                    setEditDateError('');
                  }}
                  aria-label="닫기"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Read-only context summary to avoid confusion */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 inline-flex flex-wrap items-center gap-1.5">
                      <span>기존: {editingDatePurchase.productName}</span>
                      {isOpening && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-200 text-slate-700 whitespace-nowrap">
                          기초 재고
                        </span>
                      )}
                      {editingDatePurchase.isLockerPool && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-pink-50 text-pink-700 border border-pink-200 whitespace-nowrap">
                          공용
                        </span>
                      )}
                    </span>
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">
                      {editingDatePurchase.source === 'invoice-scan' ? '명세서 스캔' : '직접 입력'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-[11px] text-slate-600 pt-1 border-t border-slate-200">
                    <div>
                      거래처:{' '}
                      <strong className="text-slate-800">
                        {editingDatePurchase.supplier || '-'}
                      </strong>
                    </div>
                    <div className="text-right font-mono-num">
                      수량:{' '}
                      <strong className="text-slate-800">
                        {formatNumber(resolved.quantity)}개
                      </strong>
                    </div>
                    <div className="font-mono-num">
                      단가:{' '}
                      <strong className="text-slate-800">
                        {formatKRW(resolved.unitPrice)}
                      </strong>
                    </div>
                    <div className="text-right font-mono-num">
                      합계:{' '}
                      <strong className={isOpening ? 'text-slate-600' : 'text-rose-700'}>
                        {formatKRW(resolved.totalAmount)}
                      </strong>
                    </div>
                  </div>
                  {isOpening && (
                    <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                      기초 재고 항목입니다. 수정해도 당일/월별 사입 지출액 집계에서는 계속 제외됩니다.
                    </p>
                  )}
                </div>

                {/* Product name input (with autocomplete) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="edit-purchase-name-input"
                      className="font-semibold text-slate-700"
                    >
                      제품명
                    </label>
                    <span className="text-[11px] text-slate-400">자동완성 지원</span>
                  </div>
                  <ImeTextInput
                    value={editProductNameValue}
                    onChangeValue={(val) => {
                      setEditProductNameValue(val);
                      if (editDateError) setEditDateError('');
                    }}
                    onSelectSuggestion={(val) => {
                      setEditProductNameValue(val);
                      if (editDateError) setEditDateError('');
                    }}
                    suggestions={knownProducts}
                    placeholder="제품명을 입력하세요"
                    ariaLabel="수정할 제품명"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  {(() => {
                    const trimmedNext = editProductNameValue.trim();
                    const isChanged =
                      trimmedNext !== '' &&
                      trimmedNext.toLowerCase() !==
                        editingDatePurchase.productName.trim().toLowerCase();
                    if (!isChanged) return null;
                    const matchedExisting = products.find(
                      (item) =>
                        item.productName.trim().toLowerCase() === trimmedNext.toLowerCase()
                    );
                    if (!matchedExisting) return null;
                    return (
                      <p className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5">
                        기존 &apos;{matchedExisting.productName}&apos; 재고/단가와 연동됩니다. (현재 보관{' '}
                        {formatNumber(matchedExisting.warehouseQty)}개 · 실단가{' '}
                        {formatKRW(matchedExisting.latestUnitPrice)})
                      </p>
                    );
                  })()}
                </div>

                {/* Date input */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="edit-purchase-date-input"
                      className="font-semibold text-slate-700"
                    >
                      입고 날짜 (YYYY-MM-DD)
                    </label>
                    <span className="text-[11px] text-slate-500 font-mono-num">
                      기존: {editingDatePurchase.date}
                    </span>
                  </div>
                  <input
                    id="edit-purchase-date-input"
                    type="date"
                    autoFocus={editFocusField === 'date'}
                    value={editDateValue}
                    onChange={(e) => {
                      setEditDateValue(e.target.value);
                      if (editDateError) setEditDateError('');
                    }}
                    className="w-full px-3 py-2 text-sm font-mono-num text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    required
                  />
                  {editDateError && (
                    <p className="text-[11px] font-medium text-rose-600">{editDateError}</p>
                  )}
                  {focusedDate && editDateValue && editDateValue !== focusedDate && (
                    <p className="text-[11px] text-amber-700">
                      현재 날짜 필터({focusedDate})가 적용되어 있어 저장 후 변경된 날짜에서 확인할 수 있습니다.
                    </p>
                  )}
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingDatePurchase(null);
                    setEditDateError('');
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                >
                  수정 저장
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};
