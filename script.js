// ==========================================
// INICIALIZACIÓN Y VARIABLES GLOBALES
// ==========================================
const map = L.map('map', {
    zoomControl: window.innerWidth > 767 
}).setView([-34.262, -62.710], 15); 

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19
}).addTo(map);

if(window.innerWidth <= 767) {
    L.control.zoom({ position: 'topright' }).addTo(map);
}

let miGrafico; 
let miGraficoMaxi; 
let ultimoLabels = []; 
let ultimoDatos = [];  
let cuentaSeleccionadaTexto = ""; 
let datosMedidores = [];      
let todasLasLecturas = [];    
let capaPuntosMapa = null;    
let filtroMunicipalActivo = false; 

// Helpers generales
const buscarClaveAnio = (obj) => {
    return Object.keys(obj).find(k => k.toLowerCase().includes("liq-a")) || "Liq-Año";
};

const extraerDireccion = (prop) => {
    if (!prop) return 'Sin Dirección';
    return prop.Ubicacion || prop.Domicilio || 'Sin Dirección';
};

const formatearPeriodoISO = (cuota, anio) => {
    const mesStr = String(cuota).padStart(2, '0');
    return `${anio}-${mesStr}`;
};

// ==========================================
// 1. CARGA INICIAL COMPLETA Y CRUCE DE DATOS
// ==========================================
fetch('lecturas.geojson')
    .then(res => res.json())
    .then(data => {
        todasLasLecturas = data.features ? data.features.map(f => f.properties) : data;
        return fetch('medidores.geojson');
    })
    .then(res => res.json())
    .then(data => {
        datosMedidores = data.features;

        const mapaMunicipalesBase = {};
        datosMedidores.forEach(f => {
            if (f.properties && f.properties.Cuenta) {
                const cuentaNormalizada = String(f.properties.Cuenta).trim();
                mapaMunicipalesBase[cuentaNormalizada] = String(f.properties["Dep-Munic"] || "").toUpperCase() === "SI";
            }
        });

        todasLasLecturas.forEach(r => {
            const padronNormalizado = String(r.Padron).trim();
            if (mapaMunicipalesBase[padronNormalizado]) {
                r["Dep-Munic"] = "SI";
            }
        });

        const periodosUnicos = [];
        const mapeoClaves = {};

        todasLasLecturas.forEach(r => {
            const keyAnio = buscarClaveAnio(r);
            const claveUnica = `${r["Liq-Cuota"]}-${r[keyAnio]}`;
            if (!mapeoClaves[claveUnica]) {
                mapeoClaves[claveUnica] = true;
                periodosUnicos.push({
                    cuota: r["Liq-Cuota"],
                    anio: r[keyAnio],
                    texto: formatearPeriodoISO(r["Liq-Cuota"], r[keyAnio])
                });
            }
        });

        periodosUnicos.sort((a, b) => a.anio - b.anio || a.cuota - b.cuota);

        const select = document.getElementById('select-periodo');
        if (select) {
            select.innerHTML = '';
            periodosUnicos.forEach(p => {
                const opt = document.createElement('option');
                opt.value = `${p.cuota}|${p.anio}`;
                opt.innerText = p.texto;
                select.appendChild(opt);
            });
            
            if (periodosUnicos.length > 0) {
                select.value = `${periodosUnicos[periodosUnicos.length-1].cuota}|${periodosUnicos[periodosUnicos.length-1].anio}`;
            }
        }

        actualizarPuntosPorMes();
        configurarBuscador();
    })
    .catch(err => console.error("Error cargando bases de datos:", err));

function toggleFiltroMunicipal() {
    filtroMunicipalActivo = !filtroMunicipalActivo;
    const btn = document.getElementById('btn-filtro-municipal');
    if (btn) {
        if (filtroMunicipalActivo) {
            btn.classList.add('activo');
        } else {
            btn.classList.remove('activo');
        }
    }
    actualizarPuntosPorMes();
}

// ==========================================
// 2. REFRESCAR PUNTOS EN EL MAPA
// ==========================================
function actualizarPuntosPorMes() {
    const selectElem = document.getElementById('select-periodo');
    if (!selectElem || !selectElem.value) return;
    const [cuota, anio] = selectElem.value.split('|');

    if (capaPuntosMapa) {
        map.removeLayer(capaPuntosMapa);
    }

    let medidoresAFiltrar = datosMedidores;
    if (filtroMunicipalActivo) {
        medidoresAFiltrar = datosMedidores.filter(f => String(f.properties["Dep-Munic"]).toUpperCase() === "SI");
    }

    const lecturasDelMes = todasLasLecturas.filter(r => String(r["Liq-Cuota"]) === cuota && String(r[buscarClaveAnio(r)]) === anio);
    const consumosMesSorted = lecturasDelMes.map(l => parseFloat(l.Consumo || 0)).sort((a, b) => b - a);
    const limiteTop10Mes = consumosMesSorted[9] || 999999;

    const mapaLecturasRapido = {};
    lecturasDelMes.forEach(l => {
        mapaLecturasRapido[String(l.Padron).trim()] = l;
    });

    capaPuntosMapa = L.layerGroup();

    medidoresAFiltrar.forEach(feature => {
        if (!feature.geometry || !feature.geometry.coordinates) return;
        
        const latlng = [feature.geometry.coordinates[1], feature.geometry.coordinates[0]];
        const idCuenta = String(feature.properties.Cuenta).trim();
        const lecturaAsociada = mapaLecturasRapido[idCuenta];
        const consumoMes = lecturaAsociada ? parseFloat(lecturaAsociada.Consumo || 0) : 0;
        const esTop10 = consumoMes >= limiteTop10Mes && consumoMes > 0;
        const esMunicipal = String(feature.properties["Dep-Munic"]).toUpperCase() === "SI";

        let marcador;

        if (esMunicipal) {
            const tamanoEscudo = esTop10 ? 26 : 20;
            const colorResplandor = esTop10 ? "#e74c3c" : "#1f78b4";
            
            // Si es Top 10, aplicamos la animación CSS de latido al contenedor del escudo
            const estiloLatido = esTop10 
                ? "animation: latido-rojo 1.2s infinite ease-in-out; border: 2px solid #e74c3c;" 
                : "border: 1px solid #1f78b4;";

            const HTMLEscudoEsfumado = L.divIcon({
                html: `<div style="
                            width: ${tamanoEscudo}px; 
                            height: ${tamanoEscudo}px; 
                            border-radius: 50%; 
                            box-shadow: 0 0 10px 3px ${colorResplandor}; 
                            background-color: white; 
                            overflow: hidden; 
                            display: flex; 
                            align-items: center; 
                            justify-content: center;
                            ${estiloLatido}">
                        <img src="logo.png" style="width: 85%; height: 85%; object-fit: contain;" />
                       </div>`,
                className: esTop10 ? 'marcador-escudo-top10' : 'marcador-escudo-estandar',
                iconSize: [tamanoEscudo, tamanoEscudo],
                iconAnchor: [tamanoEscudo / 2, tamanoEscudo / 2]
            });

            marcador = L.marker(latlng, { icon: HTMLEscudoEsfumado });
        } else {
            if (esTop10) {
                // Marcador ROJO latiente para grandes consumidores comunes
                const HTMLLatidoRojo = L.divIcon({
                    html: `<div style="
                                width: 14px;
                                height: 14px;
                                background-color: #e74c3c;
                                border: 2px solid #ffffff;
                                border-radius: 50%;
                                box-shadow: 0 0 8px #e74c3c;
                                animation: latido-rojo 1.2s infinite ease-in-out;
                            "></div>`,
                    className: 'marcador-top10-rojo',
                    iconSize: [14, 14],
                    iconAnchor: [7, 7]
                });
                marcador = L.marker(latlng, { icon: HTMLLatidoRojo });
            } else {
                // Marcador AZUL intenso para medidores normales
                marcador = L.circleMarker(latlng, {
                    radius: 6,
                    fillColor: "#1f78b4",
                    color: "#ffffff",
                    weight: 1.5,
                    fillOpacity: 0.9
                });
            }
        }

        marcador.on('click', () => mostrarFicha(feature.properties));
        marcador.addTo(capaPuntosMapa);
    });

    capaPuntosMapa.addTo(map);
}

// ==========================================
// 3. BUSCADOR
// ==========================================
function configurarBuscador() {
    const input = document.getElementById('input-busqueda');
    const resultados = document.getElementById('resultados-busqueda');
    if (!input || !resultados) return;

    input.addEventListener('input', (e) => {
        const val = e.target.value.toLowerCase();
        resultados.innerHTML = '';
        if (val.length < 2) { resultados.style.display = 'none'; return; }
        
        const filtrados = datosMedidores.filter(f => 
            String(f.properties.Ubicacion || "").toLowerCase().includes(val) || 
            String(f.properties.Domicilio || "").toLowerCase().includes(val) || 
            String(f.properties.Cuenta || "").includes(val)
        ).slice(0, 5);

        if (filtrados.length > 0) {
            filtrados.forEach(f => {
                const div = document.createElement('div');
                div.className = 'resultado-item';
                const direccion = extraerDireccion(f.properties);
                div.innerText = `${direccion} (Cuenta: ${f.properties.Cuenta})`;
                div.onclick = () => {
                    map.setView([f.geometry.coordinates[1], f.geometry.coordinates[0]], 18);
                    mostrarFicha(f.properties);
                    resultados.style.display = 'none';
                    input.value = direccion;
                    input.blur(); 
                };
                resultados.appendChild(div);
            });
            resultados.style.display = 'block';
        } else { resultados.style.display = 'none'; }
    });

    document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !resultados.contains(e.target)) {
            resultados.style.display = 'none';
        }
    });
}

// ==========================================
// 4. FICHA DE MEDIDOR Y GRÁFICOS
// ==========================================
let registrosMedidorActual = [];
let anioFiltroActual = "TODOS";

function aplicarFiltroAnioGrafico(anioSeleccionado) {
    anioFiltroActual = anioSeleccionado || "TODOS";
    renderizarBotonesAnio();

    if (!registrosMedidorActual || registrosMedidorActual.length === 0) {
        if (miGrafico) miGrafico.destroy();
        ultimoLabels = [];
        ultimoDatos = [];
        return;
    }

    const filtrados = anioFiltroActual === "TODOS"
        ? registrosMedidorActual
        : registrosMedidorActual.filter(r => String(r[buscarClaveAnio(r)]).trim() === String(anioFiltroActual).trim());

    ultimoLabels = filtrados.map(r => {
        const mesAnio = `${r["Liq-Cuota"]}/${String(r[buscarClaveAnio(r)] || "").slice(-2)}`;
        const medidorCorto = r["Nro-Medidor"] ? `(M: ${r["Nro-Medidor"]})` : '(S/M)';
        return `${mesAnio} ${medidorCorto}`;
    });
    ultimoDatos = filtrados.map(r => r.Consumo);

    dibujarGrafico(ultimoLabels, ultimoDatos);

    const modalMaxi = document.getElementById('modal-grafico-maxi');
    if (modalMaxi && modalMaxi.style.display === 'flex') {
        dibujarGraficoMaxi(ultimoLabels, ultimoDatos);
    }
}

function renderizarBotonesAnio() {
    const aniosSet = new Set();
    (registrosMedidorActual || []).forEach(r => {
        const a = String(r[buscarClaveAnio(r)] || "").trim();
        if (a) aniosSet.add(a);
    });
    const aniosOrdenados = Array.from(aniosSet).sort((a, b) => Number(a) - Number(b));

    const construirHtml = () => {
        if (aniosOrdenados.length === 0) return '';
        let btns = `<button type="button" class="btn-filtro-anio ${anioFiltroActual === 'TODOS' ? 'activo' : ''}" onclick="aplicarFiltroAnioGrafico('TODOS')">Todos</button>`;
        aniosOrdenados.forEach(anio => {
            const act = String(anioFiltroActual) === String(anio) ? 'activo' : '';
            btns += `<button type="button" class="btn-filtro-anio ${act}" onclick="aplicarFiltroAnioGrafico('${anio}')">${anio}</button>`;
        });
        return btns;
    };

    const htmlBtns = construirHtml();
    const contFicha = document.getElementById('filtro-anio-ficha');
    const contMaxi = document.getElementById('filtro-anio-maxi');
    if (contFicha) contFicha.innerHTML = htmlBtns;
    if (contMaxi) contMaxi.innerHTML = htmlBtns;
}

function mostrarFicha(prop) {
    document.getElementById('ficha-medidor').style.display = 'block';
    const idCuenta = String(prop.Cuenta).trim();
    cuentaSeleccionadaTexto = idCuenta + " - " + extraerDireccion(prop);
    
    document.getElementById('titulo-medidor').innerText = "Cuenta: " + idCuenta;
    document.getElementById('info-domicilio').innerText = extraerDireccion(prop);
    
    const selectElem = document.getElementById('select-periodo');
    const periodoSeleccionado = selectElem ? selectElem.value : '';
    if (!periodoSeleccionado) return;

    const [cuotaActiva, anioActivo] = periodoSeleccionado.split('|');

    const registrosIndiv = todasLasLecturas.filter(p => String(p.Padron).trim() === idCuenta);
    const registroMesActivo = registrosIndiv.find(r => String(r["Liq-Cuota"]) === cuotaActiva && String(r[buscarClaveAnio(r)]) === anioActivo);

    const bloqueObs = document.getElementById('bloque-observacion');
    const lblObs = document.getElementById('lbl-observacion');

    if (registroMesActivo) {
        document.getElementById('lbl-medidor').innerText = registroMesActivo["Nro-Medidor"] || 'S/D';
        document.getElementById('lbl-lectura').innerText = registroMesActivo.Lectura ? parseInt(registroMesActivo.Lectura).toLocaleString() + " kWh" : '0';
        document.getElementById('lbl-consumo').innerText = registroMesActivo.Consumo ? parseInt(registroMesActivo.Consumo).toLocaleString() + " kWh" : '0 kWh';
        document.getElementById('lbl-periodo-nombre').innerText = formatearPeriodoISO(cuotaActiva, anioActivo);
    } else {
        document.getElementById('lbl-medidor').innerText = 'Sin registro';
        document.getElementById('lbl-lectura').innerText = '-';
        document.getElementById('lbl-consumo').innerText = '-';
        document.getElementById('lbl-periodo-nombre').innerText = 'No liquidado';
    }

    const claveObservac = Object.keys(prop).find(k => k.toLowerCase().trim() === "observac");
    const valorObservac = claveObservac ? prop[claveObservac] : null;

    if (valorObservac && String(valorObservac).trim() !== "" && String(valorObservac).trim() !== "0" && String(valorObservac).toLowerCase().trim() !== "null") {
        lblObs.innerText = String(valorObservac).trim();
        bloqueObs.style.display = 'block'; 
    } else {
        bloqueObs.style.display = 'none';  
    }

    if (registrosIndiv.length === 0) {
        registrosMedidorActual = [];
        anioFiltroActual = "TODOS";
        renderizarBotonesAnio();
        if (miGrafico) miGrafico.destroy();
        document.getElementById('indicador-tendencia').innerHTML = '';
        ultimoLabels = [];
        ultimoDatos = [];
        return;
    }

    registrosIndiv.sort((a, b) => {
        const keyA = buscarClaveAnio(a);
        return a[keyA] - b[keyA] || a["Liq-Cuota"] - b["Liq-Cuota"];
    });

    registrosMedidorActual = registrosIndiv;
    anioFiltroActual = "TODOS";

    const el = document.getElementById('indicador-tendencia');
    if (registrosIndiv.length >= 2) {
        const indexActivo = registrosIndiv.findIndex(r => String(r["Liq-Cuota"]) === cuotaActiva && String(r[buscarClaveAnio(r)]) === anioActivo);
        
        if (indexActivo > 0) {
            const filaActiva = registrosIndiv[indexActivo];
            const filaAnterior = registrosIndiv[indexActivo - 1];

            const medidorActivoStr = String(filaActiva["Nro-Medidor"] || "").trim();
            const medidorAnteriorStr = String(filaAnterior["Nro-Medidor"] || "").trim();

            if (medidorActivoStr !== "" && medidorAnteriorStr !== "" && medidorActivoStr !== medidorAnteriorStr) {
                el.innerHTML = `<span style="color:#2c3e50; background:#ffffff; font-weight:bold; font-size:10px; padding:2px 6px; border-radius:3px; border:1px solid #fbf2db;">🔄 [Recambio Medidor]</span>`;
            } else {
                const ultimo = filaActiva.Consumo || 0;
                const anterior = filaAnterior.Consumo || 0;
                const diff = (((ultimo - anterior) / (anterior || 1)) * 100).toFixed(1);
                if (ultimo >= anterior) {
                    el.innerHTML = `<span style="color:#e74c3c; font-weight:bold; margin-left: 8px;">▲ +${diff}%</span>`;
                } else {
                    el.innerHTML = `<span style="color:#27ae60; font-weight:bold; margin-left: 8px;">▼ ${diff}%</span>`;
                }
            }
        } else {
            el.innerHTML = '';
        }
    } else {
        el.innerHTML = '';
    }

    aplicarFiltroAnioGrafico("TODOS");
}

function dibujarGrafico(labels, datos) {
    const ctx = document.getElementById('graficoMediciones').getContext('2d');
    if (miGrafico) miGrafico.destroy();
    Chart.register(ChartDataLabels);

    const maxVal = Math.max(...datos, 10);
    miGrafico = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                data: datos,
                backgroundColor: 'rgba(41, 128, 185, 0.75)',
                borderColor: '#2980b9',
                borderWidth: 1,
                borderRadius: 4,
                datalabels: { anchor: 'end', align: 'top', font: { size: 9, weight: 'bold' }, color: '#2c3e50' }
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false }, datalabels: { display: true } },
            scales: {
                y: { beginAtZero: true, suggestedMax: maxVal + (maxVal * 0.3), grid: { display: false }, ticks: { display: false } },
                x: { grid: { display: false }, ticks: { font: { size: 8 } } }
            }
        }
    });
}

function dibujarGraficoMaxi(labels, datos) {
    const ctxMaxi = document.getElementById('canvasGraficoMaxi').getContext('2d');
    if (miGraficoMaxi) miGraficoMaxi.destroy();

    const maxVal = Math.max(...datos, 10);

    miGraficoMaxi = new Chart(ctxMaxi, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Consumo Mensual (kWh)',
                data: datos,
                backgroundColor: 'rgba(41, 128, 185, 0.8)',
                borderColor: '#2980b9',
                borderWidth: 1.5,
                borderRadius: 6,
                datalabels: {
                    anchor: 'end',
                    align: 'top',
                    font: { size: 11, weight: 'bold' },
                    color: '#2c3e50',
                    formatter: function(value) { return parseInt(value || 0).toLocaleString() + " kWh"; }
                }
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                datalabels: { display: true }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    suggestedMax: maxVal + (maxVal * 0.25),
                    grid: { color: '#f2f4f4' },
                    ticks: { font: { size: 10 }, color: '#7f8c8d' }
                },
                x: {
                    grid: { display: false },
                    ticks: { font: { size: 10, weight: '600' }, color: '#34495e' }
                }
            }
        }
    });
}

function abrirMaxiGrafico() {
    if (!registrosMedidorActual || registrosMedidorActual.length === 0) return; 
    
    document.getElementById('modal-grafico-maxi').style.display = 'flex';
    
    document.getElementById('titulo-grafico-maxi').innerText = document.getElementById('titulo-medidor').innerText;
    document.getElementById('subtitulo-grafico-maxi').innerText = document.getElementById('info-domicilio').innerText;
    document.getElementById('indicador-tendencia-maxi').innerHTML = document.getElementById('indicador-tendencia').innerHTML;
    
    document.getElementById('lbl-medidor-maxi').innerText = document.getElementById('lbl-medidor').innerText;
    document.getElementById('lbl-lectura-maxi').innerText = document.getElementById('lbl-lectura').innerText;
    document.getElementById('lbl-consumo-maxi').innerText = document.getElementById('lbl-consumo').innerText;
    document.getElementById('lbl-periodo-nombre-maxi').innerText = document.getElementById('lbl-periodo-nombre').innerText;
    
    const obsOrigen = document.getElementById('bloque-observacion');
    const obsDestino = document.getElementById('bloque-observacion-maxi');
    if(obsOrigen && obsOrigen.style.display === 'block') {
        document.getElementById('lbl-observacion-maxi').innerText = document.getElementById('lbl-observacion').innerText;
        obsDestino.style.display = 'block';
    } else if (obsDestino) {
        obsDestino.style.display = 'none';
    }

    renderizarBotonesAnio();
    dibujarGraficoMaxi(ultimoLabels, ultimoDatos);
}

function cerrarMaxiGrafico() {
    document.getElementById('modal-grafico-maxi').style.display = 'none';
    if (miGraficoMaxi) {
        miGraficoMaxi.destroy();
        miGraficoMaxi = null;
    }
}

// ==========================================
// 5. REPORTES, VISTAS PREVIAS Y EXPORTACIÓN
// ==========================================

// Reporte 1: Consumos por Período
function verVistaPrevia() {
    const selectElem = document.getElementById('select-periodo');
    if (!selectElem || !selectElem.value) return;
    const [cuota, anio] = selectElem.value.split('|');

    const soloMunicipales = document.getElementById('chk-reporte-municipal') ? 
        document.getElementById('chk-reporte-municipal').checked : false;

    let lecturasFiltradas = todasLasLecturas.filter(r => 
        String(r["Liq-Cuota"]) === cuota && String(r[buscarClaveAnio(r)]) === anio
    );

    if (soloMunicipales) {
        lecturasFiltradas = lecturasFiltradas.filter(r => String(r["Dep-Munic"]).toUpperCase() === "SI");
    }

    lecturasFiltradas.sort((a, b) => parseFloat(b.Consumo || 0) - parseFloat(a.Consumo || 0));

    const periodoTexto = formatearPeriodoISO(cuota, anio);
    const subTituloFiltro = soloMunicipales ? " (Solo Municipales)" : "";
    
    let totalConsumoKWh = 0;

    document.getElementById('preview-titulo').innerText = `Reporte de Consumos - Período ${periodoTexto}${subTituloFiltro}`;
    document.getElementById('resumen-texto').innerText = `Total de mediciones: ${lecturasFiltradas.length}`;

    let htmlTabla = `<table class="tabla-preview" id="tabla-exportar">
        <thead>
            <tr>
                <th style="text-align:left;">Padrón / Cuenta</th>
                <th style="text-align:left;">Medidor</th>
                <th style="text-align:right;">Lectura (kWh)</th>
                <th style="text-align:right;">Consumo (kWh)</th>
                <th style="text-align:center;">Dep. Municipal</th>
            </tr>
        </thead>
        <tbody>`;

    lecturasFiltradas.forEach(r => {
        const padron = r.Padron || 'S/D';
        const medidor = r["Nro-Medidor"] || 'S/D';
        
        const lecturaNum = parseFloat(r.Lectura || 0);
        const consumoNum = parseFloat(r.Consumo || 0);
        
        totalConsumoKWh += consumoNum;

        const lectura = r.Lectura ? parseInt(lecturaNum).toLocaleString() : '0';
        const consumo = r.Consumo ? parseInt(consumoNum).toLocaleString() : '0';
        const depMunic = String(r["Dep-Munic"] || "").toUpperCase() === "SI" ? "SÍ" : "NO";

        htmlTabla += `<tr>
            <td style="text-align:left;"><strong>${padron}</strong></td>
            <td style="text-align:left;">${medidor}</td>
            <td style="text-align:right;">${lectura}</td>
            <td style="text-align:right;"><strong>${consumo}</strong></td>
            <td style="text-align:center;">${depMunic}</td>
        </tr>`;
    });

    htmlTabla += `</tbody>
        <tfoot>
            <tr style="background-color: #f2f4f4; font-weight: bold; border-top: 2px solid #2c3e50;">
                <td colspan="3" style="text-align:right;">TOTAL CONSUMO PERÍODO:</td>
                <td style="text-align:right; color: #2980b9;">${Math.round(totalConsumoKWh).toLocaleString()} kWh</td>
                <td></td>
            </tr>
        </tfoot>
    </table>`;

    document.getElementById('preview-tabla-container').innerHTML = htmlTabla;
    configurarBotonesDescarga(`Reporte_Consumos_${periodoTexto}`);
    document.getElementById('modal-reporte').style.display = 'flex';
}

// Reporte 2: Listado General de Medidores (Sin Ubicación, Con Medidor)
function verVistaPreviaListadoMedidores() {
    if (!datosMedidores || datosMedidores.length === 0) {
        alert("No hay datos de medidores cargados.");
        return;
    }

    const soloMunicipales = document.getElementById('chk-reporte-municipal') ? 
        document.getElementById('chk-reporte-municipal').checked : false;

    let filtrados = datosMedidores;
    if (soloMunicipales) {
        filtrados = datosMedidores.filter(f => 
            String(f.properties["Dep-Munic"] || "").toUpperCase() === "SI"
        );
    }

    const subTituloFiltro = soloMunicipales ? " (Solo Municipales)" : " (General)";
    document.getElementById('preview-titulo').innerText = `Listado General de Medidores${subTituloFiltro}`;
    document.getElementById('resumen-texto').innerText = `Total de registros: ${filtrados.length}`;

    let htmlTabla = `<table class="tabla-preview" id="tabla-exportar">
        <thead>
            <tr>
                <th style="text-align:left;">Padrón / Cuenta</th>
                <th style="text-align:left;">N° Medidor</th>
                <th style="text-align:left;">Domicilio</th>
                <th style="text-align:center;">Dep. Municipal</th>
                <th style="text-align:left;">Observación</th>
            </tr>
        </thead>
        <tbody>`;

    filtrados.forEach(f => {
        const p = f.properties || {};
        const padron = p.Cuenta || p.Padron || 'S/D';
        const medidor = p["Nro-Medidor"] || p.Medidor || p.medidor || 'S/M';
        const domicilio = p.Domicilio || 'S/D';
        const depMunic = String(p["Dep-Munic"] || "").toUpperCase() === "SI" ? "SÍ" : "NO";
        const observac = p.Observac || p.observac || '-';

        htmlTabla += `<tr>
            <td style="text-align:left;"><strong>${padron}</strong></td>
            <td style="text-align:left;">${medidor}</td>
            <td style="text-align:left;">${domicilio}</td>
            <td style="text-align:center;">${depMunic}</td>
            <td style="text-align:left;">${observac}</td>
        </tr>`;
    });

    htmlTabla += `</tbody></table>`;

    document.getElementById('preview-tabla-container').innerHTML = htmlTabla;
    configurarBotonesDescarga(`Listado_Medidores${soloMunicipales ? '_Municipales' : ''}`);
    document.getElementById('modal-reporte').style.display = 'flex';
}

// Reporte 3: Matriz Consolidada por Medidor (Detalle por Mes y Total)
function verVistaPreviaMatrizConsolidada() {
    if (!todasLasLecturas || todasLasLecturas.length === 0) {
        alert("No hay lecturas cargadas para consolidar.");
        return;
    }

    const soloMunicipales = document.getElementById('chk-reporte-municipal') ? 
        document.getElementById('chk-reporte-municipal').checked : false;

    const mapaPeriodos = {};
    todasLasLecturas.forEach(r => {
        const keyAnio = buscarClaveAnio(r);
        const anio = r[keyAnio];
        const cuota = String(r["Liq-Cuota"]).padStart(2, '0');
        const claveSort = `${anio}-${cuota}`;
        mapaPeriodos[claveSort] = {
            etiqueta: `${cuota}/${anio}`,
            cuota: r["Liq-Cuota"],
            anio: anio
        };
    });

    const periodosOrdenados = Object.keys(mapaPeriodos).sort();
    const mapaMedidores = {};
    
    todasLasLecturas.forEach(r => {
        const padron = String(r.Padron || 'S/D').trim();
        const medidor = String(r["Nro-Medidor"] || 'S/M').trim();
        const esMuni = String(r["Dep-Munic"] || "").toUpperCase() === "SI";

        if (soloMunicipales && !esMuni) return;

        const idUnico = `${padron}_${medidor}`;

        if (!mapaMedidores[idUnico]) {
            mapaMedidores[idUnico] = {
                padron: padron,
                medidor: medidor,
                depMunic: esMuni ? "SÍ" : "NO",
                consumosPorPeriodo: {},
                totalMedidor: 0
            };
        }

        const keyAnio = buscarClaveAnio(r);
        const anio = r[keyAnio];
        const cuota = String(r["Liq-Cuota"]).padStart(2, '0');
        const clavePeriodo = `${anio}-${cuota}`;
        const consumoNum = parseFloat(r.Consumo || 0);

        mapaMedidores[idUnico].consumosPorPeriodo[clavePeriodo] = consumoNum;
        mapaMedidores[idUnico].totalMedidor += consumoNum;
    });

    const subTituloFiltro = soloMunicipales ? " (Solo Municipales)" : "";
    document.getElementById('preview-titulo').innerText = `Matriz Consolidada de Consumos por Medidor${subTituloFiltro}`;
    document.getElementById('resumen-texto').innerText = `Total de medidores procesados: ${Object.keys(mapaMedidores).length}`;

    let htmlTabla = `<table class="tabla-preview" id="tabla-exportar">
        <thead>
            <tr>
                <th style="text-align:left;">Padrón / Cuenta</th>
                <th style="text-align:left;">N° Medidor</th>
                <th style="text-align:center;">Dep. Municipal</th>`;

    periodosOrdenados.forEach(pKey => {
        htmlTabla += `<th style="text-align:right;">${mapaPeriodos[pKey].etiqueta}</th>`;
    });

    htmlTabla += `<th style="text-align:right; background-color: #d5dbdb;">TOTAL (kWh)</th>
            </tr>
        </thead>
        <tbody>`;

    const acumuladoresMensuales = {};
    periodosOrdenados.forEach(pKey => acumuladoresMensuales[pKey] = 0);
    let granTotalGeneral = 0;

    Object.values(mapaMedidores).sort((a, b) => a.padron.localeCompare(b.padron)).forEach(item => {
        granTotalGeneral += item.totalMedidor;

        htmlTabla += `<tr>
            <td style="text-align:left;"><strong>${item.padron}</strong></td>
            <td style="text-align:left;">${item.medidor}</td>
            <td style="text-align:center;">${item.depMunic}</td>`;

        periodosOrdenados.forEach(pKey => {
            const valorConsumo = item.consumosPorPeriodo[pKey];
            if (valorConsumo !== undefined) {
                acumuladoresMensuales[pKey] += valorConsumo;
                htmlTabla += `<td style="text-align:right;">${Math.round(valorConsumo).toLocaleString()}</td>`;
            } else {
                htmlTabla += `<td style="text-align:right; color:#bdc3c7;">-</td>`;
            }
        });

        htmlTabla += `<td style="text-align:right; background-color: #f4f6f7;"><strong>${Math.round(item.totalMedidor).toLocaleString()}</strong></td>
        </tr>`;
    });

    htmlTabla += `</tbody>
        <tfoot>
            <tr style="background-color: #eaeded; font-weight: bold; border-top: 2px solid #2c3e50;">
                <td colspan="3" style="text-align:right;">SUMA TOTAL MES:</td>`;

    periodosOrdenados.forEach(pKey => {
        htmlTabla += `<td style="text-align:right; color:#2980b9;">${Math.round(acumuladoresMensuales[pKey]).toLocaleString()}</td>`;
    });

    htmlTabla += `<td style="text-align:right; color:#27ae60; background-color: #d4efdf;">${Math.round(granTotalGeneral).toLocaleString()} kWh</td>
            </tr>
        </tfoot>
    </table>`;

    document.getElementById('preview-tabla-container').innerHTML = htmlTabla;
    configurarBotonesDescarga(`Matriz_Medidores_Mensual${soloMunicipales ? '_Municipales' : ''}`);
    document.getElementById('modal-reporte').style.display = 'flex';
}

// Asignador unificado de exportaciones PDF / Excel
function configurarBotonesDescarga(nombreArchivo) {
    const btnPdf = document.getElementById('btn-descarga-final');
    if (btnPdf) {
        btnPdf.onclick = () => {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: 'portrait', format: 'a4' });
            
            const titulo = document.getElementById('preview-titulo').innerText;
            const resumen = document.getElementById('resumen-texto').innerText;

            doc.setFontSize(13);
            doc.text(titulo, 14, 15);
            doc.setFontSize(10);
            doc.text(resumen, 14, 21);
            
            doc.autoTable({ 
                html: '#tabla-exportar', 
                startY: 26, 
                theme: 'striped', 
                headStyles: { fillColor: [44, 62, 80] },
                styles: { fontSize: 8, cellPadding: 2 }
            });
            doc.save(`${nombreArchivo}.pdf`);
        };
    }

    const btnExcel = document.getElementById('btn-descarga-excel');
    if (btnExcel) {
        btnExcel.onclick = () => {
            const tabla = document.getElementById('tabla-exportar');
            if (!tabla) return;
            const wb = XLSX.utils.table_to_book(tabla, { sheet: "Datos" });
            XLSX.writeFile(wb, `${nombreArchivo}.xlsx`);
        };
    }
}

function cerrarModal() {
    document.getElementById('modal-reporte').style.display = 'none';
}

// ==========================================
// 6. VINCULACIÓN DE FUNCIONES A WINDOW (GLOBAL)
// ==========================================
window.verVistaPrevia = verVistaPrevia;
window.verVistaPreviaListadoMedidores = verVistaPreviaListadoMedidores;
window.verVistaPreviaMatrizConsolidada = verVistaPreviaMatrizConsolidada;
window.cerrarModal = cerrarModal;
window.toggleFiltroMunicipal = toggleFiltroMunicipal;
window.actualizarPuntosPorMes = actualizarPuntosPorMes;
window.abrirMaxiGrafico = abrirMaxiGrafico;
window.cerrarMaxiGrafico = cerrarMaxiGrafico;
window.aplicarFiltroAnioGrafico = aplicarFiltroAnioGrafico;
// ==========================================
// 7. CARGA POR PERÍODO Y SELECCIÓN DE MEDIDORES
// ==========================================
const USUARIO_MEDICIONES = "computos";
const CLAVE_MEDICIONES = "computos27";
let sesionMedicionesAutorizada = false;
let filasCargaPeriodo = [];
let indiceMedidorSeleccionado = -1;

function mostrarVistaLoginMedicion() {
    const formLogin = document.getElementById('form-login-medicion');
    const contMasiva = document.getElementById('contenedor-carga-masiva');
    const subtitulo = document.getElementById('subtitulo-nueva-medicion');
    const errorMsg = document.getElementById('login-error');

    if (formLogin) {
        formLogin.reset();
        formLogin.style.display = 'block';
    }
    if (contMasiva) {
        contMasiva.style.display = 'none';
    }
    if (errorMsg) {
        errorMsg.style.display = 'none';
    }
    if (subtitulo) {
        subtitulo.innerText = "Ingresa tu usuario y contraseña para continuar";
    }
}

function mostrarVistaCargaMasiva() {
    const formLogin = document.getElementById('form-login-medicion');
    const contMasiva = document.getElementById('contenedor-carga-masiva');
    const subtitulo = document.getElementById('subtitulo-nueva-medicion');

    if (formLogin) formLogin.style.display = 'none';
    if (contMasiva) contMasiva.style.display = 'flex';
    if (subtitulo) {
        subtitulo.innerText = "1) Indica Año y Cuota y carga medidores. 2) Haz clic en un medidor para ingresar su medición.";
    }

    const anioInput = document.getElementById('cm-anio');
    if (anioInput && !anioInput.value) {
        anioInput.value = new Date().getFullYear();
    }
    const fechaInput = document.getElementById('cm-fecha-actual');
    if (fechaInput && !fechaInput.value) {
        const hoy = new Date();
        const dd = String(hoy.getDate()).padStart(2, '0');
        const mm = String(hoy.getMonth() + 1).padStart(2, '0');
        const yyyy = hoy.getFullYear();
        fechaInput.value = `${dd}/${mm}/${yyyy}`;
    }
}

function validarLoginMedicion(event) {
    event.preventDefault();
    const usuario = String(document.getElementById('login-usuario').value || '').trim();
    const password = String(document.getElementById('login-password').value || '');
    const errorMsg = document.getElementById('login-error');

    if (usuario === USUARIO_MEDICIONES && password === CLAVE_MEDICIONES) {
        sesionMedicionesAutorizada = true;
        if (errorMsg) errorMsg.style.display = 'none';
        mostrarVistaCargaMasiva();
    } else {
        sesionMedicionesAutorizada = false;
        if (errorMsg) errorMsg.style.display = 'block';
    }
}

function abrirModalNuevaMedicion() {
    document.getElementById('modal-nueva-medicion').style.display = 'flex';
    if (sesionMedicionesAutorizada) {
        mostrarVistaCargaMasiva();
    } else {
        mostrarVistaLoginMedicion();
    }
}

function cerrarModalNuevaMedicion() {
    document.getElementById('modal-nueva-medicion').style.display = 'none';
}

function parsearFechaDMY(fechaStr) {
    if (!fechaStr) return 0;
    const partes = String(fechaStr).trim().split('/');
    if (partes.length === 3) {
        const d = parseInt(partes[0], 10) || 1;
        const m = parseInt(partes[1], 10) || 1;
        const y = parseInt(partes[2], 10) || 0;
        return y * 10000 + m * 100 + d;
    }
    return 0;
}

function cargarTodosMedidoresPeriodo() {
    const anio = parseInt(document.getElementById('cm-anio').value, 10);
    const cuota = parseInt(document.getElementById('cm-cuota').value, 10);
    const fechaDefecto = String(document.getElementById('cm-fecha-actual').value || '').trim();

    if (!anio || !cuota || cuota < 1 || cuota > 12) {
        alert("Ingresa un Año válido y una Cuota entre 1 y 12.");
        return;
    }

    const padronesMap = new Map();

    datosMedidores.forEach(f => {
        const p = f.properties || {};
        const cuentaStr = String(p.Cuenta || p.Padron || '').trim();
        if (!cuentaStr) return;
        padronesMap.set(cuentaStr, {
            padronRaw: /^\d+$/.test(cuentaStr) ? Number(cuentaStr) : cuentaStr,
            padronStr: cuentaStr,
            ubicacion: p.Domicilio || p.Ubicacion || 'Sin Dirección',
            nroMedidor: p.Medidor || p["Nro-Medidor"] || 'S/M',
            esMuni: String(p["Dep-Munic"] || "").toUpperCase() === "SI"
        });
    });

    todasLasLecturas.forEach(r => {
        const pStr = String(r.Padron || '').trim();
        if (!pStr) return;
        if (!padronesMap.has(pStr)) {
            padronesMap.set(pStr, {
                padronRaw: /^\d+$/.test(pStr) ? Number(pStr) : pStr,
                padronStr: pStr,
                ubicacion: r.Ubicacion || 'Sin Dirección',
                nroMedidor: r["Nro-Medidor"] || 'S/M',
                esMuni: String(r["Dep-Munic"] || "").toUpperCase() === "SI"
            });
        } else {
            const actual = padronesMap.get(pStr);
            if (!actual.ubicacion && r.Ubicacion) actual.ubicacion = r.Ubicacion;
            if ((!actual.nroMedidor || actual.nroMedidor === 'S/M') && r["Nro-Medidor"]) actual.nroMedidor = r["Nro-Medidor"];
            if (String(r["Dep-Munic"] || "").toUpperCase() === "SI") actual.esMuni = true;
        }
    });

    filasCargaPeriodo = [];
    indiceMedidorSeleccionado = -1;
    document.getElementById('panel-ingreso-seleccionado').style.display = 'none';
    document.getElementById('cm-seleccion-actual').innerText = 'Ningún medidor seleccionado';

    padronesMap.forEach((baseInfo, pStr) => {
        const regsPadron = todasLasLecturas.filter(r => String(r.Padron).trim() === pStr);
        const lecturaPeriodoExistente = regsPadron.find(r =>
            Number(r["Liq-Cuota"]) === cuota && Number(r[buscarClaveAnio(r)]) === anio
        );

        const anteriores = regsPadron
            .filter(r => !(Number(r["Liq-Cuota"]) === cuota && Number(r[buscarClaveAnio(r)]) === anio))
            .sort((a, b) => {
                const fDiff = parsearFechaDMY(b.Fecha) - parsearFechaDMY(a.Fecha);
                if (fDiff !== 0) return fDiff;
                return (Number(b[buscarClaveAnio(b)]) - Number(a[buscarClaveAnio(a)])) || (Number(b["Liq-Cuota"]) - Number(a["Liq-Cuota"]));
            });

        const ultAnt = anteriores[0] || null;
        const fechaAnterior = lecturaPeriodoExistente
            ? (lecturaPeriodoExistente["Fecha Anterior"] || (ultAnt ? ultAnt.Fecha : '-'))
            : (ultAnt ? ultAnt.Fecha : '-');
        const lecturaAnteriorNum = ultAnt && ultAnt.Lectura !== undefined && ultAnt.Lectura !== null && ultAnt.Lectura !== ''
            ? parseFloat(ultAnt.Lectura)
            : null;

        const lecturaActualVal = lecturaPeriodoExistente && lecturaPeriodoExistente.Lectura !== undefined && lecturaPeriodoExistente.Lectura !== null
            ? lecturaPeriodoExistente.Lectura
            : '';
        const consumoVal = lecturaPeriodoExistente && lecturaPeriodoExistente.Consumo !== undefined && lecturaPeriodoExistente.Consumo !== null
            ? lecturaPeriodoExistente.Consumo
            : '';

        filasCargaPeriodo.push({
            padronRaw: baseInfo.padronRaw,
            padronStr: baseInfo.padronStr,
            ubicacion: (lecturaPeriodoExistente && lecturaPeriodoExistente.Ubicacion) || baseInfo.ubicacion,
            nroMedidor: (lecturaPeriodoExistente && lecturaPeriodoExistente["Nro-Medidor"]) || baseInfo.nroMedidor,
            esMuni: baseInfo.esMuni,
            anio: anio,
            cuota: cuota,
            fechaAnterior: fechaAnterior || '-',
            lecturaAnteriorNum: lecturaAnteriorNum,
            fechaActual: (lecturaPeriodoExistente && lecturaPeriodoExistente.Fecha) || fechaDefecto,
            lecturaActual: lecturaActualVal,
            consumo: consumoVal,
            yaExistiaEnPeriodo: Boolean(lecturaPeriodoExistente),
            modificada: false
        });
    });

    filasCargaPeriodo.sort((a, b) => a.padronStr.localeCompare(b.padronStr, undefined, { numeric: true }));
    renderizarTablaCargaMedidores();
}

function renderizarTablaCargaMedidores() {
    const tbody = document.getElementById('tbody-carga-medidores');
    const filtro = String(document.getElementById('cm-filtro-texto').value || '').trim().toLowerCase();
    if (!tbody) return;

    const anio = document.getElementById('cm-anio').value;
    const cuota = String(document.getElementById('cm-cuota').value).padStart(2, '0');

    let cargadasCount = 0;
    filasCargaPeriodo.forEach(f => {
        if (f.lecturaActual !== '' && f.lecturaActual !== null && f.lecturaActual !== undefined) {
            cargadasCount++;
        }
    });

    document.getElementById('cm-resumen-estado').innerHTML =
        `Período <strong>${anio}-${cuota}</strong>: <strong>${filasCargaPeriodo.length}</strong> medidores listados (<strong>${cargadasCount}</strong> con lectura). Haz clic en una fila para ingresar medición.`;

    const indicesVisibles = [];
    filasCargaPeriodo.forEach((f, idx) => {
        if (!filtro) {
            indicesVisibles.push(idx);
            return;
        }
        const coincide =
            f.padronStr.toLowerCase().includes(filtro) ||
            String(f.ubicacion || '').toLowerCase().includes(filtro) ||
            String(f.nroMedidor || '').toLowerCase().includes(filtro);
        if (coincide) indicesVisibles.push(idx);
    });

    if (indicesVisibles.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 16px; color: #7f8c8d;">No hay medidores que coincidan con el filtro.</td></tr>`;
        return;
    }

    let html = '';
    indicesVisibles.forEach(idx => {
        const f = filasCargaPeriodo[idx];
        const seleccionada = idx === indiceMedidorSeleccionado;
        const bgStyle = seleccionada
            ? 'background-color: #fdebd0; outline: 2px solid #d35400;'
            : (f.modificada ? 'background-color: #eafaf1;' : '');

        const lectAntTexto = f.lecturaAnteriorNum !== null && !isNaN(f.lecturaAnteriorNum)
            ? Number(f.lecturaAnteriorNum).toLocaleString()
            : '-';
        const lectActTexto = (f.lecturaActual !== '' && f.lecturaActual !== null && f.lecturaActual !== undefined)
            ? Number(f.lecturaActual).toLocaleString()
            : '<span style="color:#999;">—</span>';
        const consTexto = (f.consumo !== '' && f.consumo !== null && f.consumo !== undefined)
            ? `<strong>${Number(f.consumo).toLocaleString()}</strong>`
            : '<span style="color:#999;">—</span>';

        let estadoBadge = '<span style="color:#7f8c8d;">Pendiente</span>';
        if (f.modificada) {
            estadoBadge = '<span style="color:#1e8449; font-weight:bold;">Editado</span>';
        } else if (f.yaExistiaEnPeriodo) {
            estadoBadge = '<span style="color:#2980b9; font-weight:bold;">Cargado</span>';
        }

        html += `<tr onclick="seleccionarMedidorParaCarga(${idx})" style="cursor: pointer; ${bgStyle}">
            <td style="text-align:left;"><strong>${f.padronStr}</strong></td>
            <td style="text-align:left;">${f.ubicacion}</td>
            <td style="text-align:left;">${f.nroMedidor}</td>
            <td style="text-align:center;">${f.fechaAnterior}</td>
            <td style="text-align:right;">${lectAntTexto}</td>
            <td style="text-align:center;">${f.fechaActual || '-'}</td>
            <td style="text-align:right;">${lectActTexto}</td>
            <td style="text-align:right;">${consTexto}</td>
            <td style="text-align:center;">${estadoBadge}</td>
        </tr>`;
    });

    tbody.innerHTML = html;
}

function seleccionarMedidorParaCarga(idx) {
    const f = filasCargaPeriodo[idx];
    if (!f) return;

    indiceMedidorSeleccionado = idx;
    const panel = document.getElementById('panel-ingreso-seleccionado');
    panel.style.display = 'block';

    document.getElementById('cm-seleccion-actual').innerText = `Seleccionado: Padrón ${f.padronStr} (${f.ubicacion})`;
    document.getElementById('sel-titulo-medidor').innerText = `Padrón ${f.padronStr} — ${f.ubicacion} (Medidor: ${f.nroMedidor})`;

    const lectAntStr = f.lecturaAnteriorNum !== null && !isNaN(f.lecturaAnteriorNum)
        ? `Fecha Ant.: ${f.fechaAnterior} | Lectura Ant.: ${Number(f.lecturaAnteriorNum).toLocaleString()} kWh`
        : `Fecha Ant.: ${f.fechaAnterior} | Sin lectura anterior`;
    document.getElementById('sel-info-anterior').innerText = lectAntStr;

    const fechaDefecto = String(document.getElementById('cm-fecha-actual').value || '').trim();
    document.getElementById('sel-fecha-actual').value = f.fechaActual || fechaDefecto;
    document.getElementById('sel-lectura-actual').value = (f.lecturaActual !== '' && f.lecturaActual !== null) ? f.lecturaActual : '';
    document.getElementById('sel-consumo').value = (f.consumo !== '' && f.consumo !== null) ? f.consumo : '';

    renderizarTablaCargaMedidores();
    const inputLect = document.getElementById('sel-lectura-actual');
    if (inputLect) {
        inputLect.focus();
        inputLect.select();
    }
}

function recalcularConsumoSeleccionado() {
    if (indiceMedidorSeleccionado < 0 || indiceMedidorSeleccionado >= filasCargaPeriodo.length) return;
    const f = filasCargaPeriodo[indiceMedidorSeleccionado];
    const lectAct = parseFloat(document.getElementById('sel-lectura-actual').value);
    if (!isNaN(lectAct) && f.lecturaAnteriorNum !== null && !isNaN(f.lecturaAnteriorNum)) {
        document.getElementById('sel-consumo').value = lectAct - f.lecturaAnteriorNum;
    }
}

function aplicarMedicionSeleccionada() {
    if (indiceMedidorSeleccionado < 0 || indiceMedidorSeleccionado >= filasCargaPeriodo.length) return;
    const f = filasCargaPeriodo[indiceMedidorSeleccionado];

    const fechaAct = String(document.getElementById('sel-fecha-actual').value || '').trim();
    const lectActRaw = document.getElementById('sel-lectura-actual').value;
    const consRaw = document.getElementById('sel-consumo').value;

    const lectActNum = lectActRaw !== '' ? Number(lectActRaw) : NaN;
    const consNum = consRaw !== '' ? Number(consRaw) : NaN;

    if (isNaN(lectActNum) || isNaN(consNum)) {
        alert("Ingresa una Lectura Actual y un Consumo válidos.");
        return;
    }

    f.fechaActual = fechaAct;
    f.lecturaActual = lectActNum;
    f.consumo = consNum;
    f.modificada = true;

    renderizarTablaCargaMedidores();
}

function descargarLecturasGeoJSON() {
    const geojson = {
        type: "FeatureCollection",
        name: "lecturas",
        features: todasLasLecturas.map(prop => ({
            type: "Feature",
            properties: prop,
            geometry: null
        }))
    };

    const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: "application/geo+json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = "lecturas.geojson";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function refrescarSelectorPeriodos(cuotaActiva, anioActiva) {
    const periodosUnicos = [];
    const mapeoClaves = {};

    todasLasLecturas.forEach(r => {
        const keyAnio = buscarClaveAnio(r);
        const claveUnica = `${r["Liq-Cuota"]}-${r[keyAnio]}`;
        if (!mapeoClaves[claveUnica]) {
            mapeoClaves[claveUnica] = true;
            periodosUnicos.push({
                cuota: r["Liq-Cuota"],
                anio: r[keyAnio],
                texto: formatearPeriodoISO(r["Liq-Cuota"], r[keyAnio])
            });
        }
    });

    periodosUnicos.sort((a, b) => a.anio - b.anio || a.cuota - b.cuota);

    const select = document.getElementById('select-periodo');
    if (!select) return;
    select.innerHTML = '';
    periodosUnicos.forEach(p => {
        const opt = document.createElement('option');
        opt.value = `${p.cuota}|${p.anio}`;
        opt.innerText = p.texto;
        select.appendChild(opt);
    });

    if (cuotaActiva && anioActiva) {
        select.value = `${cuotaActiva}|${anioActiva}`;
    } else if (periodosUnicos.length > 0) {
        const ultimo = periodosUnicos[periodosUnicos.length - 1];
        select.value = `${ultimo.cuota}|${ultimo.anio}`;
    }
}

function guardarYDescargarLoteMediciones() {
    if (!sesionMedicionesAutorizada) {
        mostrarVistaLoginMedicion();
        return;
    }

    const modificadas = filasCargaPeriodo.filter(f => f.modificada && f.lecturaActual !== '' && f.consumo !== '');
    if (modificadas.length === 0) {
        alert("No hay mediciones nuevas o editadas para guardar. Selecciona un medidor, ingresa su lectura y haz clic en 'Guardar Fila'.");
        return;
    }

    let cuotaUltima = null;
    let anioUltima = null;

    modificadas.forEach(f => {
        const anio = Number(f.anio);
        const cuota = Number(f.cuota);
        cuotaUltima = cuota;
        anioUltima = anio;

        const idxExistente = todasLasLecturas.findIndex(r =>
            String(r.Padron).trim() === f.padronStr &&
            Number(r["Liq-Cuota"]) === cuota &&
            Number(r[buscarClaveAnio(r)]) === anio
        );

        if (idxExistente >= 0) {
            const existing = todasLasLecturas[idxExistente];
            existing.Fecha = f.fechaActual;
            existing.Lectura = Number(f.lecturaActual);
            existing.Consumo = Number(f.consumo);
            if (f.fechaAnterior && f.fechaAnterior !== '-') {
                existing["Fecha Anterior"] = f.fechaAnterior;
            }
            if (f.esMuni) existing["Dep-Munic"] = "SI";
        } else {
            const nuevaProp = {
                Padron: f.padronRaw,
                Ubicacion: f.ubicacion,
                "Nro-Medidor": f.nroMedidor,
                Fecha: f.fechaActual,
                "Liq-Año": anio,
                "Liq-Cuota": cuota,
                Lectura: Number(f.lecturaActual),
                Consumo: Number(f.consumo),
                "Fecha Anterior": f.fechaAnterior && f.fechaAnterior !== '-' ? f.fechaAnterior : ''
            };
            if (f.esMuni) nuevaProp["Dep-Munic"] = "SI";
            todasLasLecturas.unshift(nuevaProp);
        }
    });

    refrescarSelectorPeriodos(cuotaUltima, anioUltima);
    actualizarPuntosPorMes();
    descargarLecturasGeoJSON();
    cerrarModalNuevaMedicion();
}

window.abrirModalNuevaMedicion = abrirModalNuevaMedicion;
window.cerrarModalNuevaMedicion = cerrarModalNuevaMedicion;
window.validarLoginMedicion = validarLoginMedicion;
window.cargarTodosMedidoresPeriodo = cargarTodosMedidoresPeriodo;
window.renderizarTablaCargaMedidores = renderizarTablaCargaMedidores;
window.seleccionarMedidorParaCarga = seleccionarMedidorParaCarga;
window.recalcularConsumoSeleccionado = recalcularConsumoSeleccionado;
window.aplicarMedicionSeleccionada = aplicarMedicionSeleccionada;
window.guardarYDescargarLoteMediciones = guardarYDescargarLoteMediciones;
