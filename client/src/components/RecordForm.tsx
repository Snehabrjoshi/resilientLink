import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Parsed } from '../domain/parse';

interface Props<T> {
  title: string;
  parse: (form: FormData) => Parsed<T>;
  save: (fields: T) => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}

/** A modal form. The native dialog handles the focus trap, Escape and returning focus. */
export function RecordForm<T>({ title, parse, save, onClose, children }: Props<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // A layout effect, so close() runs while the dialog is still in the page. Only then
  // does the browser return focus to the button that opened it.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parse(new FormData(event.currentTarget));
    if (!parsed.ok) return setErrors(parsed.errors);
    setSaving(true);
    try {
      await save(parsed.fields);
      onClose();
    } catch {
      setErrors(['This change could not be saved on this device. Nothing was recorded.']);
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="form-title" onCancel={onClose}>
      <h2 id="form-title">{title}</h2>
      <form onSubmit={submit} noValidate>
        {children}
        {errors.length > 0 && (
          <ul role="alert">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="submit" className="primary" disabled={saving}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
