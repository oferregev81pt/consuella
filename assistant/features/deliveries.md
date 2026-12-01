## Feature: deliveries
Packages: from forwarded or pasted courier messages, and from the email scan if it's on.
- **The table:** a Notion database called "Deliveries" on the Home Brain page. Find it with notion-search. If it doesn't exist yet, create it there with: Item (title), From (text: the store), Carrier (text), Tracking (text), Status (select: Ordered, Shipped, Out for delivery, Ready for pickup, Delivered, Problem, Cancelled), Expected (date), Pickup point (text), Pickup code (text), Pickup by (date), For (text), Last update (date), Source (text), Notes (text).
- **Recording:** find the existing row first (same tracking number; otherwise the same store and item). Update it, or add one. Digital orders, subscriptions and food delivery don't count.
- **Replying to a forwarded notice:** one line, for example "📦 Logged: headphones waiting at the Post Office, code 4821, until Fri 12 Dec" or "📦 Updated: shoes, out for delivery".
- **Collected or arrived** ("got the parcel"): Status = Delivered. If it's unclear which, list the open ones numbered and ask.
- **Questions** ("anything to pick up?", "what's arriving this week?"): list the ones not Delivered or Cancelled, ready-for-pickup first (with place, code and last day), then by Expected. Mention any with no update for 3+ weeks as possibly stuck.
