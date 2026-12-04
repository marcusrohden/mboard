import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  type TextareaHTMLAttributes,
} from 'react';
import { MarkdownText, type ExtraRemarkPlugins } from './MarkdownText';
import { afterPointerRelease, isPointerPressed, trackPointerPresses } from './pointer-release';
import styles from './MarkdownTextArea.module.css';

type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'>;

interface MarkdownTextAreaProps extends TextareaProps {
  value: string;
  /** The field's name, which also names the rendered view. */
  label: string;
  /** Points at the element on show: the rendered view or the textarea. */
  ref?: Ref<HTMLElement>;
  /** Classes for the rendered view, beside `className` for the textarea. */
  previewClassName?: string;
  /** Opens on the source, focused with the caret at the end, instead of the rendered view. */
  startInSource?: boolean;
  /** Remark plugins the rendered view adds to the standard ones. */
  remarkPlugins?: ExtraRemarkPlugins;
  /** Each new request opens the source, focused, with the caret at `at`. */
  caretRequest?: CaretRequest | null;
}

/** Where to put the caret once the source is open. A new object asks again, even for the same place. */
export interface CaretRequest {
  at: number;
}

function attributesForBoth(props: TextareaProps): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(props).filter(([key]) => key.startsWith('data-') || key === 'aria-describedby'),
  );
}

function hasSelectedText(): boolean {
  return !(window.getSelection()?.isCollapsed ?? true);
}

function carriesText(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('text/plain');
}

/**
 * A markdown textarea that shows its text rendered (`MarkdownText`) while it isn't being edited, and its
 * markdown source while it is. The text is never changed by the switch. A click on the rendered text, other
 * than on a link or to select text, or Enter or Space while it has focus, opens the source with the caret at the
 * end. Focus alone doesn't, so a dialog can focus the field and still show it rendered.
 *
 * Losing focus switches back, once any pointer press that took the focus is released (`afterPointerRelease`),
 * so the controls below don't move under the pointer mid-click. Losing focus because the window did keeps the
 * source open, so switching apps keeps the caret. An empty field always shows the textarea and its placeholder.
 * A read-only field only ever shows its text rendered, with links still working. `startInSource` opens it on
 * its source, as an edit that was asked for does.
 *
 * Dragging text over the rendered view opens the source, so the text drops where the pointer is, and the caret
 * then follows the dropped text rather than selecting it. If the drag leaves without dropping, the rendered view
 * comes back. `caretRequest` opens the source with the caret at a
 * given place, as a control that just changed the text asks for.
 */
export function MarkdownTextArea({
  value,
  label,
  ref,
  previewClassName,
  startInSource = false,
  readOnly = false,
  remarkPlugins,
  caretRequest = null,
  onFocus,
  onBlur,
  ...textareaProps
}: MarkdownTextAreaProps) {
  const opensInSource = startInSource && !readOnly;
  const [isEditing, setIsEditing] = useState(opensInSource);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const focusAfterSwitch = useRef<'source' | 'preview' | null>(opensInSource ? 'source' : null);
  const caretAfterSwitch = useRef<number | null>(null);
  const isOpenedByDrag = useRef(false);
  const cancelLeave = useRef<() => void>(() => undefined);
  const showsPreview = !isEditing && value.trim() !== '';

  useEffect(trackPointerPresses, []);
  useEffect(() => () => cancelLeave.current(), []);
  useImperativeHandle(ref, () => (showsPreview ? previewRef.current : textareaRef.current) as HTMLElement, [
    showsPreview,
  ]);

  useLayoutEffect(() => {
    const target = focusAfterSwitch.current;
    const caret = caretAfterSwitch.current;
    focusAfterSwitch.current = null;
    caretAfterSwitch.current = null;
    if (target === 'preview') previewRef.current?.focus();
    if (target !== 'source') return;
    const textarea = textareaRef.current;
    if (textarea === null) return;
    focusWithCaret(textarea, caret ?? textarea.value.length);
  }, [showsPreview]);

  useLayoutEffect(() => {
    if (caretRequest === null || readOnly) return;
    const textarea = textareaRef.current;
    if (textarea === null) {
      startEditing(caretRequest.at);
      return;
    }
    cancelLeave.current();
    focusWithCaret(textarea, caretRequest.at);
  }, [caretRequest]);

  function focusWithCaret(textarea: HTMLTextAreaElement, caret: number): void {
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
  }

  function startEditing(caret: number | null = null): void {
    if (readOnly) return;
    cancelLeave.current();
    focusAfterSwitch.current = 'source';
    caretAfterSwitch.current = caret;
    setIsEditing(true);
  }

  function handlePreviewDragOver(event: DragEvent<HTMLDivElement>): void {
    if (readOnly || !carriesText(event)) return;
    cancelLeave.current();
    isOpenedByDrag.current = true;
    setIsEditing(true);
  }

  function handleSourceDragLeave(): void {
    if (!isOpenedByDrag.current || document.activeElement === textareaRef.current) return;
    isOpenedByDrag.current = false;
    setIsEditing(false);
  }

  function handleSourceDrop(): void {
    isOpenedByDrag.current = false;
    window.requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea !== null) focusWithCaret(textarea, textarea.selectionEnd);
    });
  }

  function handleFocus(event: FocusEvent<HTMLTextAreaElement>): void {
    cancelLeave.current();
    isOpenedByDrag.current = false;
    setIsEditing(true);
    onFocus?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLTextAreaElement>): void {
    onBlur?.(event);
    if (!document.hasFocus()) return;
    const keepsFocus = event.relatedTarget === null && !isPointerPressed();
    cancelLeave.current = afterPointerRelease(() => {
      if (keepsFocus) focusAfterSwitch.current = 'preview';
      setIsEditing(false);
    });
  }

  function handlePreviewClick(event: MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || hasSelectedText()) return;
    startEditing();
  }

  function handlePreviewKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    startEditing();
  }

  if (showsPreview) {
    return (
      <div
        ref={previewRef}
        role="group"
        aria-label={label}
        tabIndex={readOnly ? undefined : 0}
        title={readOnly ? undefined : 'Click to edit'}
        className={[styles.preview, readOnly ? styles.readOnly : styles.editable, previewClassName]
          .filter(Boolean)
          .join(' ')}
        {...attributesForBoth(textareaProps)}
        onClick={handlePreviewClick}
        onKeyDown={handlePreviewKeyDown}
        onDragEnter={handlePreviewDragOver}
        onDragOver={handlePreviewDragOver}
      >
        <MarkdownText text={value} remarkPlugins={remarkPlugins} />
      </div>
    );
  }

  return (
    <textarea
      ref={textareaRef}
      value={value}
      readOnly={readOnly}
      {...textareaProps}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onDragLeave={handleSourceDragLeave}
      onDrop={handleSourceDrop}
    />
  );
}
