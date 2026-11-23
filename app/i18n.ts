// Admin language follows the merchant's Shopify admin language. English, Arabic and Urdu cover the
// menu and page titles; other languages fall back to English until their strings are added.
// The Arabic and Urdu text needs a native-speaker review before release.
export const RTL = ["ar", "ur", "he", "fa"];

const STRINGS: Record<string, Record<string, string>> = {
  ar: {
    Home: "الرئيسية", Dashboard: "لوحة التحكم", Inbox: "صندوق الوارد", "Orders & COD": "الطلبات والدفع عند الاستلام", Automations: "الأتمتة", "Cart recovery": "استرداد السلة", Campaigns: "الحملات",
    Templates: "القوالب", WhatsApp: "واتساب", Logs: "السجلات", Analytics: "التحليلات", "AI Command": "مساعد الذكاء الاصطناعي", Settings: "الإعدادات", "Message log": "سجل الرسائل", "Create campaign": "إنشاء حملة",
    "Customer preview": "معاينة العميل", "WhatsApp connection": "اتصال واتساب", "Reminders & delivery": "التذكيرات والتسليم", "Customer self-service": "الخدمة الذاتية للعملاء",
    "Reviews & cross-sell": "التقييمات والبيع المتقاطع", Plan: "الخطة", "Compliance records": "سجلات الامتثال", "Webhooks & API": "الويب هوك وواجهة API", "Analytics data": "بيانات التحليلات",
  },
  ur: {
    Home: "ہوم", Dashboard: "ڈیش بورڈ", Inbox: "ان باکس", "Orders & COD": "آرڈرز اور کیش آن ڈیلیوری", Automations: "آٹومیشن", "Cart recovery": "کارٹ ریکوری", Campaigns: "مہمات",
    Templates: "ٹیمپلیٹس", WhatsApp: "واٹس ایپ", Logs: "لاگز", Analytics: "تجزیات", "AI Command": "اے آئی کمانڈ", Settings: "سیٹنگز", "Message log": "پیغامات کا ریکارڈ", "Create campaign": "مہم بنائیں",
    "Customer preview": "کسٹمر پیش نظارہ", "WhatsApp connection": "واٹس ایپ کنکشن", "Reminders & delivery": "یاد دہانیاں اور ترسیل", "Customer self-service": "کسٹمر سیلف سروس",
    "Reviews & cross-sell": "ریویوز اور کراس سیل", Plan: "پلان", "Compliance records": "تعمیل کا ریکارڈ", "Webhooks & API": "ویب ہُکس اور API", "Analytics data": "تجزیاتی ڈیٹا",
  },
};

export const translate = (locale: string, text: string) => STRINGS[locale]?.[text] ?? text;

/** Shopify's admin locale ("ur", "ar-SA", "en-GB"...) to a language this app has strings for, else English. */
export const adminLocale = (raw: string | null | undefined) => {
  const base = (raw ?? "").toLowerCase().split(/[-_]/)[0];
  return base && STRINGS[base] ? base : "en";
};
