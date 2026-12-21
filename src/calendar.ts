const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
});
export const businessDay = (s: string) =>
  s.length === 10 ? s : calendar.format(new Date(s));
export const displayDate = (s: string) =>
  businessDay(s).split("-").reverse().join("/");
