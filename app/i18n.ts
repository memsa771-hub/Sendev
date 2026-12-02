// Admin language follows the merchant's Shopify admin language. English, Arabic and Urdu cover the
// menu and page titles; other languages fall back to English until their strings are added.
// The Arabic and Urdu text needs a native-speaker review before release.
export const RTL = ["ar", "ur", "he", "fa"];

const STRINGS: Record<string, Record<string, string>> = {
  ar: {
    Home: "الرئيسية", Dashboard: "لوحة التحكم", Inbox: "صندوق الوارد", "Orders & COD": "الطلبات والدفع عند الاستلام", Automations: "الأتمتة", Campaigns: "الحملات",
    WhatsApp: "واتساب", Analytics: "التحليلات", "AI Command": "مساعد الذكاء الاصطناعي", Settings: "الإعدادات", "Create campaign": "إنشاء حملة",
    "Customer preview": "معاينة العميل", "Customer self-service": "الخدمة الذاتية للعملاء", "Reviews & cross-sell": "التقييمات والبيع المتقاطع",
    "Message templates": "قوالب الرسائل", "Plan & billing": "الخطة والفوترة", "Report filters": "عوامل تصفية التقارير",
  },
  ur: {
    Home: "ہوم", Dashboard: "ڈیش بورڈ", Inbox: "ان باکس", "Orders & COD": "آرڈرز اور کیش آن ڈیلیوری", Automations: "آٹومیشن", Campaigns: "مہمات",
    WhatsApp: "واٹس ایپ", Analytics: "تجزیات", "AI Command": "اے آئی کمانڈ", Settings: "سیٹنگز", "Create campaign": "مہم بنائیں",
    "Customer preview": "کسٹمر پیش نظارہ", "Customer self-service": "کسٹمر سیلف سروس", "Reviews & cross-sell": "ریویوز اور کراس سیل",
    "Message templates": "میسج ٹیمپلیٹس", "Plan & billing": "پلان اور بلنگ", "Report filters": "رپورٹ فلٹرز",
  },
};

export const translate = (locale: string, text: string) => STRINGS[locale]?.[text] ?? text;

/** Shopify's admin locale ("ur", "ar-SA", "en-GB"...) to a language this app has strings for, else English. */
export const adminLocale = (raw: string | null | undefined) => {
  const base = (raw ?? "").toLowerCase().split(/[-_]/)[0];
  return base && STRINGS[base] ? base : "en";
};
