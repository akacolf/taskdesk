// The one QR code of the app: every QR code (the phone app's download, the phone's pairing and invite codes, WhatsApp's
// link code) is drawn here, so all of them read the same way and all can be opened full screen.
// - Sharp at every size: an SVG (qrcode's own renderer), not a bitmap scaled by the browser (a 240 px PNG shown at
//   180 px gave uneven, blurred modules).
// - Black on pure white with the standard quiet zone of 4 modules, in the dark theme too (the white is part of the
//   image, so no theme color reaches it).
// - Fewer, bigger modules: error correction L (7 %). A code on a screen is never torn or dirty, and L drops a version
//   for the pairing link (41 → 37 modules a side) and the network invite (49 → 41).
// - A click (or Enter/Space) opens it as large as the window allows (QrFull: in-app dialog, square, white, Esc, a
//   click anywhere or the close button closes it, focus goes back to the code).
import { useEffect, useRef, useState } from "react";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Dialog, DialogContent, DialogPortal, DialogTitle } from "./components/ui/dialog.tsx";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { IconButton, Skeleton } from "./ui.tsx";
import { qrSvgUrl } from "./qr.ts";

/** A QR code of `text` as an image address ('' until it is made). */
export function useQr(text: string | null | undefined): string {
  const [img, setImg] = useState("");
  useEffect(() => {
    if (!text) return setImg("");
    let live = true;
    qrSvgUrl(text)
      .then((d) => live && setImg(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [text]);
  return img;
}

/**
 * A QR code that opens full screen. `text`: what it encodes (drawn here); `src`: an image made elsewhere (only when
 * the text is not known here). `alt` names it, for screen readers and as the full-screen view's title.
 */
export function QrCode({ text, src, alt, size = 180, skeleton = "pair-qr-skel" }: { text?: string | null; src?: string | null; alt: string; size?: number; skeleton?: string }) {
  const tr = useT();
  const made = useQr(text);
  const img = made || src || "";
  const [full, setFull] = useState(false);
  const open = useRef<HTMLButtonElement | null>(null);
  // Focus goes back to the code it was opened from (the view is unmounted, so Radix has nothing to give it back to).
  const close = () => {
    setFull(false);
    requestAnimationFrame(() => open.current?.focus({ preventScroll: true }));
  };
  if (!img) return <Skeleton shape="block" className={skeleton} />;
  return (
    <>
      <UiButton ref={open} variant="ghost" className="qr-open" onClick={() => setFull(true)} data-tip={tr("Show larger")} aria-label={tr("Show larger: {name}", { name: alt })} aria-haspopup="dialog">
        <img src={img} width={size} height={size} alt={alt} draggable={false} />
        <span className="qr-expand" aria-hidden="true">
          <I.expand />
        </span>
      </UiButton>
      {full && <QrFull img={img} alt={alt} onClose={close} />}
    </>
  );
}

/** The code as large as the window allows, over the app. Its Esc wins over the page's (PairPhone checks `.qr-full`). */
function QrFull({ img, alt, onClose }: { img: string; alt: string; onClose: () => void }) {
  const tr = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const keep = (e: Event) => e.preventDefault();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogPortal>
        <DialogContent className="qr-full" aria-describedby={undefined} onClick={onClose} onEscapeKeyDown={keep} onPointerDownOutside={keep}>
          <div className="qr-full-bar">
            <DialogTitle asChild>
              <span className="qr-full-name">{alt}</span>
            </DialogTitle>
            <IconButton autoFocus onClick={onClose} tip={tr("Close · esc")} label={tr("Close")}>
              <I.close />
            </IconButton>
          </div>
          <div className="qr-full-stage">
            <img src={img} alt={alt} draggable={false} />
          </div>
        </DialogContent>
      </DialogPortal>
    </Dialog>
  );
}
