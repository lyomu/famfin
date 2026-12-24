import { useEffect, useRef, useState } from 'react';
import { Modal } from './ui';

const VIEW = 240;
const OUTPUT = 256;
const LIMIT = 65_536;

/** Square crop with zoom and drag; always uploads a small re-encoded JPEG, never the original file. */
export function PhotoCropper({
  file,
  onClose,
  onSave,
}: {
  file: File;
  onClose: () => void;
  onSave: (dataUrl: string) => Promise<void>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    drag = useRef<{ x: number; y: number } | null>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null),
    [zoom, setZoom] = useState(1),
    [offset, setOffset] = useState({ x: 0, y: 0 }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const reader = new FileReader(),
      img = new Image();
    img.onload = () => setImage(img);
    img.onerror = () => setError('That file is not a readable image.');
    reader.onload = () => (img.src = String(reader.result));
    reader.readAsDataURL(file);
    return () => {
      img.onload = null;
      reader.onload = null;
    };
  }, [file]);

  function draw(target: HTMLCanvasElement, size: number) {
    const context = target.getContext('2d');
    if (!context || !image) return;
    const scale = (size / Math.min(image.width, image.height)) * zoom,
      width = image.width * scale,
      height = image.height * scale,
      ratio = size / VIEW;
    const clamp = (value: number, extent: number) =>
      Math.min((extent - size) / 2, Math.max((size - extent) / 2, value * ratio));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    context.drawImage(
      image,
      (size - width) / 2 + clamp(offset.x, width),
      (size - height) / 2 + clamp(offset.y, height),
      width,
      height,
    );
  }
  useEffect(() => {
    if (canvas.current) draw(canvas.current, VIEW);
  });

  async function save() {
    const output = document.createElement('canvas');
    output.width = output.height = OUTPUT;
    draw(output, OUTPUT);
    let quality = 0.9,
      dataUrl = output.toDataURL('image/jpeg', quality);
    while (dataUrl.length * 0.75 > LIMIT && quality > 0.3) {
      quality -= 0.1;
      dataUrl = output.toDataURL('image/jpeg', quality);
    }
    setBusy(true);
    setError('');
    try {
      await onSave(dataUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.');
      setBusy(false);
    }
  }
  return (
    <Modal title="Crop your photo" onClose={onClose}>
      <div className="cropper">
        <canvas
          ref={canvas}
          width={VIEW}
          height={VIEW}
          tabIndex={0}
          aria-label="Photo preview. Drag or use the arrow keys to position it."
          onPointerDown={(e) => {
            drag.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current)
              setOffset({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
          }}
          onPointerUp={() => (drag.current = null)}
          onKeyDown={(e) => {
            const step = {
              ArrowLeft: [-8, 0],
              ArrowRight: [8, 0],
              ArrowUp: [0, -8],
              ArrowDown: [0, 8],
            }[e.key];
            if (!step) return;
            e.preventDefault();
            setOffset({ x: offset.x + step[0]!, y: offset.y + step[1]! });
          }}
        />
        <label>
          Zoom{' '}
          <input
            type="range"
            min="1"
            max="3"
            step="0.05"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="negative">
          {error}
        </p>
      )}
      <div className="modalactions">
        <button className="btn secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="btn" disabled={!image || busy} onClick={() => void save()}>
          {busy ? 'Uploading…' : 'Save photo'}
        </button>
      </div>
    </Modal>
  );
}
