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
    photoMissing: "⚠️ I couldn't find that photo on this computer.",
    voiceOff: '🎙️ Voice notes are switched off. Could you type it?',
    groupOn: (name) => `👋 I'm here. I only read messages that say my name (${name}), reply to me, or 👍 one of my messages. Nothing else is read or saved. /ungroup stops it.`,
    groupOnWithChecks: (name, what) => `👋 I'm here. I only read messages that say my name (${name}), reply to me, or 👍 one of my messages. I also check ${what}; anything else is dropped unread. /ungroup stops it.`,
    groupChecks: { vouchers: 'photos for vouchers', school: 'messages about tests and homework', deliveries: 'courier and pickup notices' },
    groupOff: '👋 I stopped listening in this group.',
    groupNewChat: '🧹 Started a new conversation in this group.',
    featureOn: (name) => `✅ ${name} is on.`,
    featureOff: (name) => `⏸️ ${name} is off.`,
    reminderRefused: (why) => `⚠️ I couldn't set that reminder (${why}). Could you give me the day and time again?`,
    reminderFrom: (name) => `(from ${name})`,
    schoolMarkFailed: "⚠️ I couldn't mark that homework.",
    featureList: (lines, url) => `*Features*\n${lines}\n\nOwners can switch them here ("turn off the week ahead") or at ${url} on the assistant's computer.`,
    weekAheadStart: '🗓️ Week ahead',
    mailStart: '📬 From email:',
    mailAsk: "Add them? Reply 'yes', 'yes 1', or 👍",
    leaveNow: ({ inMin, title, time, place, drive, total }) =>
      `🚗 ${inMin <= 1 ? 'Time to leave *now*' : `Leave in ${inMin} min`} for *${title}* (${time}, ${place}).\nAbout ${drive} min drive from home; I allowed ${total} min with traffic and parking (no live traffic).`,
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
    photoMissing: '⚠️ לא מצאתי את התמונה הזו אצלי.',
    voiceOff: '🎙️ הודעות קוליות כבויות כרגע. אפשר לכתוב לי?',
    groupOn: (name) => `👋 אני כאן. אני קוראת רק הודעות שפונות אליי בשם (${name}), תגובות להודעות שלי, או 👍 על הודעה שלי. כל השאר לא נקרא ולא נשמר. /ungroup מפסיק.`,
    groupOnWithChecks: (name, what) => `👋 אני כאן. אני קוראת רק הודעות שפונות אליי בשם (${name}), תגובות להודעות שלי, או 👍 על הודעה שלי. אני גם בודקת ${what}; כל השאר נזרק בלי שנקרא. /ungroup מפסיק.`,
    groupChecks: { vouchers: 'תמונות של שוברים', school: 'הודעות על מבחנים ושיעורי בית', deliveries: 'הודעות על חבילות ואיסוף' },
    groupOff: '👋 הפסקתי להקשיב בקבוצה הזו.',
    groupNewChat: '🧹 התחלנו שיחה חדשה בקבוצה.',
    featureOn: (name) => `✅ ${name} פועל.`,
    featureOff: (name) => `⏸️ ${name} כבוי.`,
    reminderRefused: (why) => `⚠️ לא הצלחתי לקבוע את התזכורת (${why}). אפשר לכתוב שוב את היום והשעה?`,
    reminderFrom: (name) => `(מ${name})`,
    schoolMarkFailed: '⚠️ לא הצלחתי לסמן את שיעורי הבית האלה.',
    featureList: (lines, url) => `*תכונות*\n${lines}\n\nבעלים יכולים להדליק ולכבות כאן ("תכבי את סיכום השבוע") או ב-${url} במחשב של העוזרת.`,
    weekAheadStart: '🗓️ השבוע הבא',
    mailStart: '📬 מהמייל:',
    mailAsk: "להוסיף? ענו 'כן', 'כן 1', או 👍",
    leaveNow: ({ inMin, title, time, place, drive, total }) =>
      `🚗 ${inMin <= 1 ? 'כדאי לצאת *עכשיו*' : `כדאי לצאת בעוד ${inMin} דק'`} ל*${title}* (${time}, ${place}).\nבערך ${drive} דק' נסיעה מהבית, ולקחתי ${total} דק' כולל פקקים וחניה (בלי תנועה בזמן אמת).`,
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
