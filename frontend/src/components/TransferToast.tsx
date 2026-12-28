import { Check, CircleAlert, FileDown, LoaderCircle, X } from 'lucide-react';

export type TransferToastState = {
  /** receiving: bytes still arriving; done: saved to disk; error: failed. */
  phase: 'receiving' | 'done' | 'error';
  fileName: string;
  message?: string;
  percent?: number;
  savedPath?: string;
};

type Props = {
  transfer: TransferToastState;
  onReveal: (path: string) => void;
  onClose: () => void;
};

/** Compact transfer pill pinned to the terminal corner: icon + name on the
 * first line, quiet status on the second, with a hairline progress track.
 * Replaces the old single-line banner with the loud solid-blue button. */
export function TransferToast({ transfer, onReveal, onClose }: Props) {
  const { phase, fileName, message, percent, savedPath } = transfer;
  const clamped = percent === undefined ? undefined : Math.max(0, Math.min(100, Math.round(percent)));
  const status = phase === 'error'
    ? (message || '传输失败')
    : phase === 'done'
      ? '已保存'
      : clamped === undefined ? '正在接收…' : `正在接收 · ${clamped}%`;
  return <div className={`transfer-toast ${phase}`} role="status">
    <span className="transfer-toast-icon">
      {phase === 'receiving' ? <LoaderCircle className="spin" size={15} /> : phase === 'done' ? <Check size={15} /> : <CircleAlert size={15} />}
    </span>
    <div className="transfer-toast-body">
      <strong title={savedPath || fileName}>{fileName || message || '文件传输'}</strong>
      <small>{status}</small>
    </div>
    {phase === 'done' && savedPath && <button className="transfer-toast-action" title={savedPath} onClick={() => onReveal(savedPath)}><FileDown size={13} />显示</button>}
    <button className="transfer-toast-close" aria-label="关闭传输提示" onClick={onClose}><X size={13} /></button>
    {phase === 'receiving' && <span className="transfer-toast-progress"><i style={{ width: `${clamped ?? 0}%` }} className={clamped === undefined ? 'indeterminate' : ''} /></span>}
  </div>;
}
