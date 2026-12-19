// Shared pieces for the embedded admin UI. Layout and controls are Polaris web components
// (s-page, s-section, ...); only the WhatsApp phone preview has custom styling (styles/whatsapp.css).
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { SaveBar, useAppBridge } from "@shopify/app-bridge-react";
import { translate } from "../i18n";

// ---------- WhatsApp preview ----------

export function Phone({ name, children }: { name: string; children: ReactNode }) {
  const initials = name.split(/[\s-]+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <div className="wa-phone" role="img" aria-label={`WhatsApp preview of a message from ${name}`}>
      <div className="wa-in">
        <div className="wa-sb" aria-hidden><span>9:41</span><i /></div>
        <div className="wa-h" aria-hidden>
          <svg viewBox="0 0 24 24" width="20" height="20" {...line}><path d="M15 18l-6-6 6-6" /></svg>
          <div className="wa-av">{initials}<b><svg viewBox="0 0 24 24" width="8" height="8" {...line} strokeWidth={4}><path d="M20 6 9 17l-5-5" /></svg></b></div>
          <div className="wa-who"><div className="wa-n">{name}</div><div className="wa-s">Business account</div></div>
          <div className="wa-ic">
            <svg viewBox="0 0 24 24" width="18" height="18" {...line}><path d="M15 10l5-3v10l-5-3M3 7h12v10H3z" /></svg>
            <svg viewBox="0 0 24 24" width="17" height="17" {...line}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>
          </div>
        </div>
        <div className="wa-b">
          <div className="wa-day">Today</div>
          {children}
        </div>
        <div className="wa-f" aria-hidden>
          <div className="wa-input">
            <svg viewBox="0 0 24 24" width="18" height="18" {...line}><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 10h.01M15 10h.01" /></svg>
            Message
          </div>
          <div className="wa-mic"><svg viewBox="0 0 24 24" width="17" height="17" {...line}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></div>
        </div>
      </div>
    </div>
  );
}

const replyIcon = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

export function Bubble(props: { children: ReactNode; time?: string; out?: boolean; buttons?: string[]; footer?: string }) {
  return (
    <div className={`wa-msg ${props.out ? "out" : ""}`}>
      <div className="wa-bub">
        {props.children}
        {props.footer && <div className="wa-foot">{props.footer}</div>}
        <div className="wa-tm">{props.time ?? "9:41 AM"}{props.out && <span className="wa-tick" aria-label="Read">✓✓</span>}</div>
      </div>
      {props.buttons?.map((b) => <div key={b} className="wa-btn">{replyIcon}{b}</div>)}
    </div>
  );
}

export const PhoneNote = ({ children }: { children: ReactNode }) => <div className="wa-note">{children}</div>;

/** Fills {{n}} with sample values; a missing value stays visible as {{n}}. */
export const fill = (body: string, values: string[]) =>
  body.replace(/\{\{\s*(\d+)\s*\}\}/g, (m, i) => values[Number(i) - 1] || m);

// ---------- Status badges ----------

type Tone = "success" | "critical" | "warning" | "info" | "neutral" | "caution";

const MESSAGE_STATUS: Record<string, [Tone, string]> = {
  queued: ["info", "Queued"],
  processing: ["info", "Sending"],
  sent: ["neutral", "Sent"],
  delivered: ["success", "Delivered"],
  read: ["success", "Read"],
  failed: ["critical", "Failed"],
  cancelled: ["neutral", "Cancelled"],
};

export function MessageStatus({ status }: { status: string }) {
  const [tone, label] = MESSAGE_STATUS[status] ?? ["neutral", status];
  return <s-badge tone={tone}>{label}</s-badge>;
}

// ---------- Forms: Shopify's contextual save bar ----------

/**
 * Local draft of a settings form. While it differs from `initial`, Shopify's save bar shows
 * "Save / Discard" and blocks leaving the page until the merchant chooses.
 */
export function useDraft<T extends Record<string, unknown>>(initial: T) {
  const [draft, setDraft] = useState(initial);
  const [base, setBase] = useState(initial);
  // New loader data (after saving) becomes the new baseline.
  if (JSON.stringify(initial) !== JSON.stringify(base)) {
    setBase(initial);
    setDraft(initial);
  }
  const set = useCallback((patch: Partial<T>) => setDraft((d) => ({ ...d, ...patch })), []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  return { draft, set, dirty, discard: () => setDraft(base) };
}

export function FormSaveBar(props: { id: string; open: boolean; saving: boolean; onSave: () => void; onDiscard: () => void }) {
  return (
    <SaveBar id={props.id} open={props.open}>
      <button variant="primary" onClick={props.onSave} loading={props.saving ? "" : undefined} disabled={props.saving}></button>
      <button onClick={props.onDiscard} disabled={props.saving}></button>
    </SaveBar>
  );
}

/** Shopify toast ("Saved", errors). */
export function useToast() {
  const shopify = useAppBridge();
  return (message: string, isError = false) => shopify.toast.show(message, { isError });
}

// ---------- Value helpers for Polaris inputs ----------

type ValueEvent = Event & { currentTarget: { value: string } };
type CheckedEvent = Event & { currentTarget: { checked: boolean } };
export const val = (e: Event) => (e as ValueEvent).currentTarget.value;
export const checked = (e: Event) => (e as CheckedEvent).currentTarget.checked;

/** Polaris empty state with a short explanation and an optional action. */
export function Empty(props: { heading: string; children: ReactNode; action?: ReactNode }) {
  return (
    <s-box padding="large">
      <s-empty-state heading={props.heading}>
        <s-paragraph slot="subheading">{props.children}</s-paragraph>
        {props.action}
      </s-empty-state>
    </s-box>
  );
}

/** `when` is the send time already formatted in the store's time zone, e.g. "Nov 16, 2:30 PM". */
export function CampaignStatus({ status, when }: { status: string; when: string }) {
  if (status === "scheduled") return <s-badge tone="info">{`Scheduled · ${when}`}</s-badge>;
  if (status === "sending") return <s-badge tone="warning">Sending</s-badge>;
  if (status === "sent") return <s-badge tone="success">Sent</s-badge>;
  if (status === "failed") return <s-badge tone="critical">Failed</s-badge>;
  if (status === "stopped") return <s-badge>Stopped</s-badge>;
  return <s-badge>Cancelled</s-badge>;
}

/** Opens a Shopify admin page (e.g. "/orders/123") from inside the embedded app, via App Bridge. */
export const openAdmin = (path: string) => () => {
  window.open(`shopify://admin${path}`, "_top");
};

/** The merchant's Shopify admin language, set by the app layout. */
export const LocaleContext = createContext("en");

/** Translates menu and page titles into the merchant's Shopify admin language. */
export function useT() {
  const locale = useContext(LocaleContext);
  return (text: string) => translate(locale, text);
}

/** Shown on a page whose feature isn't in the merchant's plan. The page stays usable to look at. */
export function LockedBanner({ feature, plan }: { feature: string; plan: string }) {
  return (
    <s-banner tone="info" heading={`${feature} is on the ${plan} plan`}>
      You can look around, but this feature stays off until you upgrade.
      <s-button slot="secondary-actions" href="/app/settings/plan">View plans</s-button>
    </s-banner>
  );
}
