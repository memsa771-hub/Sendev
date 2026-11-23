// Shared pieces for the embedded admin UI. Layout and controls are Polaris web components
// (s-page, s-section, ...); only the WhatsApp phone preview has custom styling (styles/whatsapp.css).
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { SaveBar, useAppBridge } from "@shopify/app-bridge-react";
import { translate } from "../i18n";

// ---------- WhatsApp preview ----------

export function Phone({ name, children }: { name: string; children: ReactNode }) {
  const initials = name.split(/[\s-]+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="wa-phone" aria-label="WhatsApp preview">
      <div className="wa-in">
        <div className="wa-h">
          <div className="wa-av">{initials}</div>
          <div><div className="wa-n">{name}</div><div className="wa-s">Business account</div></div>
        </div>
        <div className="wa-b">{children}</div>
      </div>
    </div>
  );
}

export function Bubble(props: { children: ReactNode; time?: string; out?: boolean; buttons?: string[] }) {
  return (
    <div className={`wa-msg ${props.out ? "out" : ""}`}>
      <div className="wa-bub">
        {props.children}
        <div className="wa-tm">{props.time ?? "9:41 AM"}</div>
      </div>
      {props.buttons?.map((b) => <div key={b} className="wa-btn">{b}</div>)}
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

export function TemplateStatus({ s }: { s: string }) {
  if (s === "APPROVED") return <s-badge tone="success">Approved</s-badge>;
  if (s === "PENDING" || s === "IN_APPEAL") return <s-badge tone="warning">In review</s-badge>;
  if (s === "NOT_SUBMITTED") return <s-badge>Not submitted</s-badge>;
  if (s === "FAILED") return <s-badge tone="critical">Not accepted</s-badge>;
  if (s === "FLAGGED") return <s-badge tone="warning">Internal review</s-badge>;
  if (s === "REJECTED") return <s-badge tone="critical">Rejected</s-badge>;
  return <s-badge tone="caution">{s.charAt(0) + s.slice(1).toLowerCase()}</s-badge>;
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
