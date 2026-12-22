const sources = {
  who: {
    label: "World Health Organization: Blood safety and availability",
    url: "https://www.who.int/news-room/fact-sheets/detail/blood-safety-and-availability",
  },
  preparation: {
    label: "NHS Blood and Transplant: Giving blood for the first time",
    url: "https://www.blood.co.uk/the-donation-process/giving-blood-for-the-first-time/",
  },
  aftercare: {
    label: "NHS Blood and Transplant: After your donation",
    url: "https://www.blood.co.uk/the-donation-process/after-your-donation/",
  },
  eligibility: {
    label: "NHS Blood and Transplant: Who can give blood",
    url: "https://www.blood.co.uk/who-can-give-blood/",
  },
};

const faq = [
  {
    matches: /\b(hello|hi|hey|good morning|good afternoon|good evening)\b/,
    answer:
      "Hello! I can share general blood-donation information from a curated FAQ. Ask about preparing, what happens at a donation, aftercare, or where to get eligibility advice.",
    sources: [],
  },
  {
    matches: /\b(eligible|eligibility|can i donate|who can donate|should i donate)\b/,
    answer:
      "Donation eligibility depends on your location's current age, health, travel, and donation-history rules. A trained staff member at your local blood service must assess each person; this guide cannot decide whether you can donate. If you have a personal health question, contact a qualified healthcare professional or donation center.",
    sources: [sources.eligibility],
  },
  {
    matches: /\b(prepare|preparation|before (my )?donation|before donating)\b/,
    answer:
      "Follow the instructions from your local blood service and answer its health questions honestly. Requirements differ by location. For example, NHS Blood and Transplant describes a health questionnaire and water at the appointment; use your own center's advice rather than treating another country's rules as universal.",
    sources: [sources.preparation],
  },
  {
    matches: /\b(aftercare|after donating|after donation|recover|feeling faint)\b/,
    answer:
      "Follow the donation staff's aftercare instructions. NHS Blood and Transplant advises resting, having a drink and snack, keeping the pressure dressing on, and avoiding heavy lifting with the donation arm for the rest of the day. If you feel unwell or symptoms persist, contact your donation center or a healthcare professional.",
    sources: [sources.aftercare],
  },
  {
    matches: /\b(process|what happens|how .*donat|donation work|blood collection)\b/,
    answer:
      "Donation services use local donor-selection procedures. WHO recommends screening donated blood for transfusion-transmissible infections and testing blood groups and compatibility before use. The exact appointment steps depend on the local service.",
    sources: [sources.who],
  },
  {
    matches: /\b(blood group|blood type|abo|rhesus|rh factor|compatib)\b/,
    answer:
      "Blood groups include the ABO and Rh systems. A hospital or blood service must perform the appropriate tests to determine compatibility; do not use a chat guide to decide whether blood is suitable for a person.",
    sources: [sources.who],
  },
];

const fallbackAnswer =
  "I don't have a verified FAQ answer for that. Please contact your local blood donation service or a qualified healthcare professional for advice. This is a curated FAQ, not live AI or medical advice.";

export function answerDonationFaq(message) {
  const normalized = message.normalize("NFKC").toLowerCase();
  const match = faq.find(({ matches }) => matches.test(normalized));

  return {
    reply: match?.answer ?? fallbackAnswer,
    mode: "curated-faq",
    sources: match?.sources ?? [],
  };
}
