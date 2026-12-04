import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Check,
  FlipHorizontal2,
  Italic,
  Plus,
  RotateCw,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type { Attachment, ImageTextLayer } from '../types/chat';

export interface StagedAttachment {
  localId: string;
  file: File;
  previewUrl?: string;
  kind: 'image' | 'file';
  name: string;
  size: number;
  mimeType: string;
  /** Đã upload thành công (id do server cấp). Gửi lại sau lỗi không phải upload lại tệp này. */
  uploaded?: Attachment;
}

interface ImageWysiwygModalProps {
  item: StagedAttachment;
  onClose: () => void;
  onApply: (localId: string, editedFile: File, editedPreviewUrl: string) => void;
}

type FilterPreset = 'none' | 'bright' | 'contrast' | 'mono';

const FILTER_CSS: Record<FilterPreset, string> = {
  none: 'none',
  bright: 'brightness(1.12) saturate(1.08)',
  contrast: 'contrast(1.18) saturate(1.12)',
  mono: 'grayscale(1) contrast(1.08)',
};

const FILTER_LABELS: Array<{ id: FilterPreset; label: string }> = [
  { id: 'none', label: 'Ảnh gốc' },
  { id: 'bright', label: 'Sáng rõ' },
  { id: 'contrast', label: 'Tương phản' },
  { id: 'mono', label: 'Đen trắng' },
];

const TEXT_COLORS = ['#ffffff', '#0f172a', '#ef4444', '#facc15', '#22c55e', '#3b82f6'];

export function ImageWysiwygModal({ item, onClose, onApply }: ImageWysiwygModalProps) {
  const [layers, setLayers] = useState<ImageTextLayer[]>([
    {
      id: 'layer-1',
      text: 'Nhấn đúp để sửa chữ',
      xPercent: 50,
      yPercent: 82,
      fontSize: 28,
      color: '#ffffff',
      background: 'dark',
      bold: true,
      italic: false,
    },
  ]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>('layer-1');
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [filter, setFilter] = useState<FilterPreset>('none');
  const [saving, setSaving] = useState(false);
  const [dragState, setDragState] = useState<{
    id: string;
    startX: number;
    startY: number;
    origXPercent: number;
    origYPercent: number;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const dxPercent = ((e.clientX - dragState.startX) / rect.width) * 100;
      const dyPercent = ((e.clientY - dragState.startY) / rect.height) * 100;
      const nextX = Math.max(8, Math.min(92, dragState.origXPercent + dxPercent));
      const nextY = Math.max(8, Math.min(92, dragState.origYPercent + dyPercent));

      setLayers((prev) =>
        prev.map((layer) =>
          layer.id === dragState.id ? { ...layer, xPercent: nextX, yPercent: nextY } : layer
        )
      );
    };

    const handleUp = () => setDragState(null);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragState]);

  const addTextLayer = () => {
    const newId = `layer-${Date.now()}`;
    const newLayer: ImageTextLayer = {
      id: newId,
      text: 'Ghi chú mới',
      xPercent: 50,
      yPercent: Math.min(80, 24 + layers.length * 14),
      fontSize: 26,
      color: '#ffffff',
      background: 'dark',
      bold: true,
      italic: false,
    };
    setLayers((prev) => [...prev, newLayer]);
    setSelectedLayerId(newId);
  };

  const updateSelectedLayer = (patch: Partial<ImageTextLayer>) => {
    if (!selectedLayerId) return;
    setLayers((prev) =>
      prev.map((l) => (l.id === selectedLayerId ? { ...l, ...patch } : l))
    );
  };

  const deleteSelectedLayer = () => {
    if (!selectedLayerId) return;
    setLayers((prev) => prev.filter((l) => l.id !== selectedLayerId));
    setSelectedLayerId(null);
  };

  const handleSave = async () => {
    const imgEl = imgRef.current;
    if (!imgEl || !item.previewUrl) return;
    setSaving(true);

    try {
      const naturalW = imgEl.naturalWidth || 1200;
      const naturalH = imgEl.naturalHeight || 900;
      const isRotatedOdd = Math.abs(rotation) % 180 === 90;
      const canvasW = isRotatedOdd ? naturalH : naturalW;
      const canvasH = isRotatedOdd ? naturalW : naturalH;

      const canvas = document.createElement('canvas');
      canvas.width = canvasW;
      canvas.height = canvasH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Draw transformed base image
      ctx.save();
      ctx.filter = FILTER_CSS[filter];
      ctx.translate(canvasW / 2, canvasH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipX ? -1 : 1, 1);
      ctx.drawImage(imgEl, -naturalW / 2, -naturalH / 2, naturalW, naturalH);
      ctx.restore();

      // Scale font sizes proportionally from displayed stage width to full image canvas width
      const stageWidth = stageRef.current?.getBoundingClientRect().width || 600;
      const scaleFactor = canvasW / stageWidth;

      for (const layer of layers) {
        const text = layer.text.trim();
        if (!text) continue;
        const pxSize = Math.round(layer.fontSize * scaleFactor);
        const fontStyle = `${layer.italic ? 'italic ' : ''}${layer.bold ? '700 ' : '500 '}${pxSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.font = fontStyle;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const x = (layer.xPercent / 100) * canvasW;
        const y = (layer.yPercent / 100) * canvasH;
        const lines = text.split('\n');
        const lineHeight = pxSize * 1.25;
        const maxWidth = Math.max(...lines.map((line) => ctx.measureText(line).width));
        const totalHeight = lines.length * lineHeight;

        if (layer.background !== 'none') {
          const padX = Math.round(16 * scaleFactor);
          const padY = Math.round(10 * scaleFactor);
          const rectX = x - maxWidth / 2 - padX;
          const rectY = y - totalHeight / 2 - padY;
          const rectW = maxWidth + padX * 2;
          const rectH = totalHeight + padY * 2;
          const radius = Math.round(10 * scaleFactor);

          ctx.fillStyle =
            layer.background === 'dark'
              ? 'rgba(15, 23, 42, 0.78)'
              : 'rgba(255, 255, 255, 0.92)';
          ctx.beginPath();
          ctx.roundRect(rectX, rectY, rectW, rectH, radius);
          ctx.fill();
        }

        ctx.fillStyle = layer.color;
        if (layer.background === 'none') {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
          ctx.shadowBlur = Math.round(8 * scaleFactor);
          ctx.shadowOffsetY = Math.round(2 * scaleFactor);
        } else {
          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
        }

        lines.forEach((line, idx) => {
          const lineY = y - ((lines.length - 1) * lineHeight) / 2 + idx * lineHeight;
          ctx.fillText(line, x, lineY);
        });
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png', 0.94)
      );
      if (!blob) return;

      const baseName = item.name.replace(/\.[^.]+$/, '');
      const editedFile = new File([blob], `${baseName}-da-chinh-sua.png`, {
        type: 'image/png',
      });
      const editedPreviewUrl = URL.createObjectURL(editedFile);
      onApply(item.localId, editedFile, editedPreviewUrl);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa văn bản trực tiếp trên ảnh"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Chỉnh sửa ảnh &amp; văn bản trực tiếp (WYSIWYG)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kéo thả để di chuyển chữ, gõ trực tiếp lên khung chữ để chỉnh nội dung trước khi gửi
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng trình sửa ảnh"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Workspace body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_290px]">
          {/* Interactive WYSIWYG Image Stage */}
          <div className="flex items-center justify-center overflow-auto bg-slate-100 p-6 dark:bg-slate-950">
            <div
              ref={stageRef}
              onClick={() => setSelectedLayerId(null)}
              className="relative inline-block max-h-[64vh] max-w-full select-none overflow-hidden rounded-xl border border-slate-200 bg-slate-900 shadow-lg dark:border-slate-800"
            >
              {item.previewUrl && (
                <img
                  ref={imgRef}
                  src={item.previewUrl}
                  alt={item.name}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  style={{
                    transform: `rotate(${rotation}deg) scaleX(${flipX ? -1 : 1})`,
                    filter: FILTER_CSS[filter],
                  }}
                  className="block max-h-[62vh] max-w-full object-contain transition-transform duration-150"
                />
              )}

              {/* Direct WYSIWYG editable & draggable text overlays */}
              {layers.map((layer) => {
                const isSelected = layer.id === selectedLayerId;
                const bgClass =
                  layer.background === 'dark'
                    ? 'bg-slate-900/80'
                    : layer.background === 'light'
                      ? 'bg-white/90'
                      : 'bg-transparent';
                return (
                  <div
                    key={layer.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedLayerId(layer.id);
                    }}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
                      e.stopPropagation();
                      setSelectedLayerId(layer.id);
                      setDragState({
                        id: layer.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origXPercent: layer.xPercent,
                        origYPercent: layer.yPercent,
                      });
                    }}
                    style={{
                      left: `${layer.xPercent}%`,
                      top: `${layer.yPercent}%`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className={`absolute cursor-move rounded-lg px-3 py-1.5 transition-shadow ${bgClass} ${
                      isSelected
                        ? 'ring-2 ring-blue-500 ring-offset-1 ring-offset-slate-900/50'
                        : 'hover:ring-1 hover:ring-white/60'
                    }`}
                  >
                    <textarea
                      aria-label={`Nội dung chữ trên ảnh ${layer.id}`}
                      value={layer.text}
                      rows={Math.max(1, layer.text.split('\n').length)}
                      onFocus={() => setSelectedLayerId(layer.id)}
                      onChange={(e) =>
                        setLayers((prev) =>
                          prev.map((l) =>
                            l.id === layer.id ? { ...l, text: e.target.value } : l
                          )
                        )
                      }
                      style={{
                        fontSize: `${layer.fontSize}px`,
                        color: layer.color,
                        fontWeight: layer.bold ? 700 : 500,
                        fontStyle: layer.italic ? 'italic' : 'normal',
                        textShadow:
                          layer.background === 'none'
                            ? '0 2px 8px rgba(0,0,0,0.7)'
                            : 'none',
                      }}
                      className="min-w-[140px] max-w-[360px] resize-none bg-transparent text-center font-display leading-snug outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Controls sidebar */}
          <div className="flex flex-col gap-5 overflow-y-auto border-t border-slate-200 p-5 dark:border-slate-800 lg:border-t-0 lg:border-l">
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Lớp văn bản trực tiếp
                </span>
                <button
                  type="button"
                  onClick={addTextLayer}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm chữ
                </button>
              </div>

              {selectedLayer ? (
                <div className="space-y-3.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                      <Type className="h-3.5 w-3.5" />
                      Kiểu chữ đang chọn
                    </span>
                    <button
                      type="button"
                      onClick={deleteSelectedLayer}
                      aria-label="Xóa lớp chữ đang chọn"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa
                    </button>
                  </div>

                  <div>
                    <label
                      htmlFor="img-layer-text"
                      className="mb-1 block text-xs text-slate-600 dark:text-slate-400"
                    >
                      Nội dung hiển thị
                    </label>
                    <input
                      id="img-layer-text"
                      type="text"
                      value={selectedLayer.text}
                      onChange={(e) => updateSelectedLayer({ text: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                      <label htmlFor="img-font-size">Cỡ chữ</label>
                      <span className="font-mono tabular-nums">{selectedLayer.fontSize}px</span>
                    </div>
                    <input
                      id="img-font-size"
                      type="range"
                      min={16}
                      max={54}
                      value={selectedLayer.fontSize}
                      onChange={(e) =>
                        updateSelectedLayer({ fontSize: Number(e.target.value) })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateSelectedLayer({ bold: !selectedLayer.bold })}
                        aria-label="In đậm chữ trên ảnh"
                        aria-pressed={selectedLayer.bold}
                        className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                          selectedLayer.bold
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        <Bold className="h-3.5 w-3.5" />
                        Đậm
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSelectedLayer({ italic: !selectedLayer.italic })}
                        aria-label="In nghiêng chữ trên ảnh"
                        aria-pressed={selectedLayer.italic}
                        className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                          selectedLayer.italic
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        <Italic className="h-3.5 w-3.5" />
                        Nghiêng
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
                      {(['none', 'dark', 'light'] as const).map((bg) => (
                        <button
                          key={bg}
                          type="button"
                          onClick={() => updateSelectedLayer({ background: bg })}
                          className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            selectedLayer.background === bg
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {bg === 'none' ? 'Trong' : bg === 'dark' ? 'Nền tối' : 'Nền sáng'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-xs text-slate-600 dark:text-slate-400">
                      Màu chữ
                    </span>
                    <div className="flex items-center gap-2">
                      {TEXT_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Chọn màu chữ ${hex}`}
                          onClick={() => updateSelectedLayer({ color: hex })}
                          style={{ backgroundColor: hex }}
                          className={`h-7 w-7 rounded-full border transition-transform ${
                            selectedLayer.color === hex
                              ? 'scale-110 border-blue-500 ring-2 ring-blue-500/40'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  Nhấn vào một lớp chữ trên ảnh hoặc bấm &ldquo;Thêm chữ&rdquo; để chỉnh sửa.
                </p>
              )}
            </div>

            {/* Transform & Filter controls */}
            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <span className="mb-2.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Xoay &amp; Bộ lọc ảnh
              </span>
              <div className="mb-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Xoay 90°
                </button>
                <button
                  type="button"
                  onClick={() => setFlipX((f) => !f)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  Lật ngang
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {FILTER_LABELS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      filter === f.id
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            {saving ? 'Đang xuất ảnh...' : 'Áp dụng chỉnh sửa'}
          </button>
        </div>
      </div>
    </div>
  );
}
