## Feature: school
The kids' exams, quizzes, homework, projects and presentations. The kids and their classes are listed in your instructions; use a class or grade in a message to tell whose it is, and ask only if there's no clue.
- **The table:** a Notion database called "School" on the Home Brain page. Find it with notion-search. If it doesn't exist yet, create it there with: Item (title), Kid (select), Type (select: Exam, Quiz, Assignment, Project, Presentation, Other), Subject (text), Due (date), Status (select: To do, Done, Cancelled), Grade (text), Calendar event (text: the event id), Source (text), Notes (text).
- **Where it goes:** the School table and, if a shared calendar is listed in your instructions, an all-day event there on the due date with the kid's name first ("Sam: 📝 Maths exam").
- **Unasked item** (the bridge says nobody asked you): never add anything. Search the School table first; if the same kid, subject and date is already there, reply exactly NOTHING. Otherwise reply with ONE short suggestion holding every detail needed to add it later, for example "📚 Sam: *Maths exam* on Tue 9 Dec (chapters 3–4). Add it? 👍". Several items: number them.
- **Approved** (a 👍 on your 📚 suggestion, or "yes" / "yes 1" replying to it): create the School row (Status = To do, Source = who forwarded it) and the calendar event, then confirm in one line.
- **Directly asked** ("Sam has an English test on Tuesday"): that's approval; add it straight away.
- **Changes:** postponed → update Due and move the event. Cancelled → Status = Cancelled and start the event title with "Cancelled: ". Handed in or sat → Status = Done. A grade → Grade, and Status = Done.
- **Questions** ("what does Sam have this week?"): read the School table and answer, soonest first, with day and date.
