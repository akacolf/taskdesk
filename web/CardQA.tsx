// Questions on a card (server/cardqa.ts; docs/cards.md "Questions on a card"): under an option (or a whole stack card)
// the person's questions and the agent's answers, and the small field to ask one. "?" next to an option opens the
// field; ↵ sends (empty: "Explain this option"), esc closes. Nothing is picked; the card keeps its buttons.
import { useEffect, useRef, useState } from "react";
import type { CardQuestion } from "./api.ts";
import { Textarea } from "./components/ui/textarea.tsx";
import { Md } from "./md.tsx";
import { MediaList } from "./Chat.tsx";
import { useT } from "./i18n.ts";

/** The questions of one option (`option` a number), or of the whole card (`option` null: questions without one). */
export const questionsFor = (qa: CardQuestion[] | undefined, option: number | null) => (qa ?? []).filter((q) => (option === null ? q.option === undefined : q.option === option));

/** The questions and answers under an option or a card. */
export function QuestionThread({ qa, option }: { qa?: CardQuestion[]; option: number | null }) {
  const tr = useT();
  const list = questionsFor(qa, option);
  if (!list.length) return null;
  return (
    <div className="card-qa" aria-label={tr("Questions on this card")}>
      {list.map((q) => (
        <div key={q.id} className="card-qa-item">
          <div className="card-qa-q">
            <span className="card-qa-who">{tr("You")}</span> {q.q}
          </div>
          {q.a ? (
            <div className="card-qa-a">
              <Md text={q.a} />
              {!!q.media?.length && <MediaList paths={q.media} />}
            </div>
          ) : (
            <div className="card-qa-a waiting" role="status">
              <span className="card-qa-dots" aria-hidden /> {tr("The agent answers…")}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The field to ask a question on an option or a card. ↵ sends (empty text: the default "Explain" question when
 *  `emptyOk`), ⇧↵ a new line, esc closes. */
export function AskField({ onSend, onClose, placeholder, emptyOk = true }: { onSend: (text: string) => void; onClose: () => void; placeholder?: string; emptyOk?: boolean }) {
  const tr = useT();
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const send = () => {
    if (!text.trim() && !emptyOk) return;
    onSend(text.trim());
    setText("");
    onClose();
  };
  return (
    <div className="card-ask">
      <Textarea
        ref={ref}
        rows={2}
        className="card-ask-field"
        value={text}
        placeholder={placeholder ?? tr("Your question on this option. ↵ sends, empty ↵ asks for an explanation")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            send();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        onBlur={() => !text.trim() && onClose()}
      />
    </div>
  );
}
