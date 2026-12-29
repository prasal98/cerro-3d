// Disposición de controles: hoja «Más», SOS siempre visible y alto de la barra inferior.
const more = $('#more');
const toggleMore = open => { more.hidden = !open; $('#mas').setAttribute('aria-expanded', open); };
$('#mas').onclick = () => { $('#panel').hidden = true; toggleMore(more.hidden); };
more.addEventListener('click', e => { if (e.target.closest('button')) toggleMore(false); });
document.querySelector('nav').addEventListener('click', e => { if (e.target.closest('[data-a]')) toggleMore(false); });
map.on('click', () => toggleMore(false));
$('#sos').onclick = () => { toggleMore(false); actions.sos(); };
$('#yo').onclick = () => actions.gps();
new ResizeObserver(() => document.documentElement.style.setProperty('--dock', $('#dock').offsetHeight + 'px')).observe($('#dock'));
