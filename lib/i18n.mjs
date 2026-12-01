// Built-in text per language. Claude's own replies follow the language of each message;
// these strings cover what the bridge says by itself and the morning brief layout.
// To add a language, copy the `en` block and translate it.

const STRINGS = {
  en: {
    languageName: 'English',
    error: '⚠️ Something went wrong on my side. Please try again in a moment.',
    newChat: '🧹 Started a new conversation.',
    voiceUnclear: "🎙️ I couldn't make out that recording. Could you try again or type it?",
    voiceFailed: '🎙️ Something went wrong with the voice note. Could you type it?',
    backOnline: (reason) => `🔧 I was offline (${reason}) and restarted myself. Back online now.`,
    briefSections: ['⚠️ Overdue / today', '🔁 Routines', '🛡️ Warranties & renewals', '📅 Today'],
    briefClosing: "Reply here when something's done ✅",
    rainChance: (p) => `${p}% chance of rain ☔`,
    weather: {
      0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Fog',
      51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
      66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow',
      80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers',
      95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm',
    },
  },
  he: {
    languageName: 'Hebrew',
    error: '⚠️ משהו השתבש אצלי. נסו שוב בעוד רגע.',
    newChat: '🧹 התחלנו שיחה חדשה.',
    voiceUnclear: '🎙️ לא הצלחתי להבין את ההקלטה. אפשר לנסות שוב או לכתוב לי?',
    voiceFailed: '🎙️ משהו השתבש עם ההודעה הקולית. אפשר לכתוב לי?',
    backOnline: (reason) => `🔧 הייתי מנותקת (${reason}) והפעלתי את עצמי מחדש. חזרתי.`,
    briefSections: ['⚠️ באיחור / היום', '🔁 שגרות', '🛡️ אחריות וחידושים', '📅 היום'],
    briefClosing: 'אפשר לענות לי פה כשמשהו בוצע ✅',
    rainChance: (p) => `סיכוי לגשם ${p}% ☔`,
    weather: {
      0: 'בהיר', 1: 'בהיר בעיקר', 2: 'מעונן חלקית', 3: 'מעונן', 45: 'ערפל', 48: 'ערפל',
      51: 'טפטוף קל', 53: 'טפטוף', 55: 'טפטוף חזק', 61: 'גשם קל', 63: 'גשם', 65: 'גשם חזק',
      66: 'גשם קפוא', 67: 'גשם קפוא', 71: 'שלג קל', 73: 'שלג', 75: 'שלג כבד', 77: 'שלג',
      80: 'ממטרים', 81: 'ממטרים', 82: 'ממטרים עזים', 85: 'ממטרי שלג', 86: 'ממטרי שלג',
      95: 'סופת רעמים', 96: 'סופת רעמים', 99: 'סופת רעמים',
    },
  },
};

const EMOJI = {
  0: '☀️', 1: '🌤️', 2: '⛅', 3: '☁️', 45: '🌫️', 48: '🌫️', 51: '🌦️', 53: '🌦️', 55: '🌧️',
  61: '🌦️', 63: '🌧️', 65: '🌧️', 66: '🌧️', 67: '🌧️', 71: '🌨️', 73: '🌨️', 75: '❄️', 77: '❄️',
  80: '🌦️', 81: '🌧️', 82: '⛈️', 85: '🌨️', 86: '🌨️', 95: '⛈️', 96: '⛈️', 99: '⛈️',
};

export const t = (lang) => STRINGS[lang] || STRINGS.en;

/** WMO weather code → [words, emoji] in the given language. */
export const weatherWords = (lang, code) => [t(lang).weather[code] || '', EMOJI[code] || '🌡️'];
