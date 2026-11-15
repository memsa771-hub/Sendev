// Admin language. English, Arabic and Urdu cover the menu and page titles, as in the client's spec;
// other languages fall back to English until their strings are added.
// The Arabic and Urdu text needs a native-speaker review before release.
export const UI_LANGUAGES: [string, string][] = [
  ["en", "English"], ["ar", "العربية · Arabic"], ["ur", "اردو · Urdu"], ["fr", "Français · French"], ["es", "Español · Spanish"], ["de", "Deutsch · German"],
  ["pt", "Português · Portuguese"], ["it", "Italiano · Italian"], ["tr", "Türkçe · Turkish"], ["ru", "Русский · Russian"], ["zh-CN", "简体中文 · Chinese (Simplified)"], ["zh-TW", "繁體中文 · Chinese (Traditional)"],
  ["ja", "日本語 · Japanese"], ["ko", "한국어 · Korean"], ["hi", "हिन्दी · Hindi"], ["bn", "বাংলা · Bengali"], ["id", "Bahasa Indonesia · Indonesian"], ["ms", "Bahasa Melayu · Malay"],
  ["th", "ไทย · Thai"], ["vi", "Tiếng Việt · Vietnamese"], ["nl", "Nederlands · Dutch"], ["pl", "Polski · Polish"], ["sv", "Svenska · Swedish"], ["da", "Dansk · Danish"],
  ["no", "Norsk · Norwegian"], ["fi", "Suomi · Finnish"], ["el", "Ελληνικά · Greek"], ["he", "עברית · Hebrew"], ["fa", "فارسی · Persian"], ["sw", "Kiswahili · Swahili"],
];

export const CURRENCIES = ["USD","EUR","GBP","PKR","INR","BDT","LKR","AED","SAR","BHD","KWD","QAR","OMR","JOD","EGP","MYR","IDR","THB","PHP","VND","SGD","CAD","AUD","NZD","CHF","JPY","CNY","HKD","KRW","TRY","ZAR","NGN","KES","BRL","MXN","SEK","NOK","DKK","PLN"];

export const RTL = ["ar", "ur", "he", "fa"];

const STRINGS: Record<string, Record<string, string>> = {
  ar: {
    Home: "الرئيسية", Inbox: "صندوق الوارد", "Orders & COD": "الطلبات والدفع عند الاستلام", Automations: "الأتمتة", "Cart recovery": "استرداد السلة", Campaigns: "الحملات",
    Templates: "القوالب", Analytics: "التحليلات", "AI Command": "مساعد الذكاء الاصطناعي", Settings: "الإعدادات", "Message log": "سجل الرسائل", "Create campaign": "إنشاء حملة",
    "Customer preview": "معاينة العميل", "WhatsApp connection": "اتصال واتساب", "Reminders & delivery": "التذكيرات والتسليم", "Customer self-service": "الخدمة الذاتية للعملاء",
    "Reviews & cross-sell": "التقييمات والبيع المتقاطع", Plan: "الخطة", "Compliance records": "سجلات الامتثال", "Webhooks & API": "الويب هوك وواجهة API", "Language & currency": "اللغة والعملة", "Analytics data": "بيانات التحليلات",
  },
  ur: {
    Home: "ہوم", Inbox: "ان باکس", "Orders & COD": "آرڈرز اور کیش آن ڈیلیوری", Automations: "آٹومیشن", "Cart recovery": "کارٹ ریکوری", Campaigns: "مہمات",
    Templates: "ٹیمپلیٹس", Analytics: "تجزیات", "AI Command": "اے آئی کمانڈ", Settings: "سیٹنگز", "Message log": "پیغامات کا ریکارڈ", "Create campaign": "مہم بنائیں",
    "Customer preview": "کسٹمر پیش نظارہ", "WhatsApp connection": "واٹس ایپ کنکشن", "Reminders & delivery": "یاد دہانیاں اور ترسیل", "Customer self-service": "کسٹمر سیلف سروس",
    "Reviews & cross-sell": "ریویوز اور کراس سیل", Plan: "پلان", "Compliance records": "تعمیل کا ریکارڈ", "Webhooks & API": "ویب ہُکس اور API", "Language & currency": "زبان اور کرنسی", "Analytics data": "تجزیاتی ڈیٹا",
  },
};

export const translate = (locale: string, text: string) => STRINGS[locale]?.[text] ?? text;
