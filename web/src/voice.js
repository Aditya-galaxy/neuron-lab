// Voice commands via the browser's Web Speech API (works in Chrome; not in every embedded browser).
let rec = null;

export function toggleVoice(btn, commands, toast) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Voice needs Chrome (Web Speech API not available here).'); return; }
  if (rec) { rec.onend = null; rec.stop(); rec = null; btn.classList.remove('on'); toast('Voice off', 1500); return; }
  rec = new SR(); rec.continuous = true; rec.interimResults = false; rec.lang = 'en-US';
  rec.onresult = (e) => {
    const txt = e.results[e.results.length - 1][0].transcript.toLowerCase().trim();
    const key = Object.keys(commands).sort((a, b) => b.length - a.length).find((k) => txt.includes(k));
    if (key) { commands[key](txt); toast(`🎙 “${txt}”`, 1800); } else toast(`🎙 didn't catch a command in “${txt}”`, 2200);
  };
  rec.onerror = (e) => { toast('Voice error: ' + e.error); };
  rec.onend = () => { if (rec) rec.start(); }; // keep listening
  rec.start(); btn.classList.add('on');
  toast('Listening: play · pause · two photon · electron · tissue · layer four · all layers · orientation · reset', 4000);
}
