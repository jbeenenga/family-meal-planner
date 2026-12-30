// Minimaler Kalender-Ersatz für Browsertests: liefert eine iCal-Datei mit Terminen der Woche 4.–10. Januar 2027.
import { createServer } from 'node:http';

const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//DE
BEGIN:VEVENT
UID:a@test
DTSTART;TZID=Europe/Berlin:20270106T100000
DTEND;TZID=Europe/Berlin:20270106T110000
SUMMARY:Jonas: Zahnarzt
END:VEVENT
BEGIN:VEVENT
UID:b@test
DTSTART;VALUE=DATE:20270106
DTEND;VALUE=DATE:20270107
SUMMARY:Mia: Ausflug
END:VEVENT
BEGIN:VEVENT
UID:c@test
DTSTART;TZID=Europe/Berlin:20270107T160000
DTEND;TZID=Europe/Berlin:20270107T170000
SUMMARY:Müllabfuhr
END:VEVENT
END:VCALENDAR
`;
createServer((req, res) => {
  if (req.url !== '/geheim.ics') return void res.writeHead(404).end();
  res.setHeader('content-type', 'text/calendar');
  res.end(ics);
}).listen(3104, '127.0.0.1');
