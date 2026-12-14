// menagori's colour button: the colour picker with the editor's undo and recent colours.
// A drag in the picker is one undo step (beginGesture, then the live changes are held);
// a single pick is its own step. Every picked colour goes into the recent colours.

import { ColorPicker } from './ColorPicker';
import './canvasPick'; // the eyedropper picks from the canvas (reference images too)
import { beginGesture, holdHistory, rememberColor, useEditor } from '../state/store';

export function ColorInput({ value, label, onChange, className, id, disabled }: { value: string; label: string; onChange: (hex: string) => void; className?: string; id?: string; disabled?: boolean }) {
  const { recentColors } = useEditor();
  return (
    <ColorPicker
      value={value} label={label} className={className} id={id} disabled={disabled} recent={recentColors}
      onDragStart={() => beginGesture()}
      onDragEnd={(c) => rememberColor(c)}
      onChange={(c, live) => {
        if (!live) { onChange(c); rememberColor(c); return; }
        holdHistory(true);
        try { onChange(c); } finally { holdHistory(false); }
      }}
    />
  );
}
