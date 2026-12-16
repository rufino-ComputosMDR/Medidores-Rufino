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

    ultimoLabels = registrosIndiv.map(r => {
        const mesAnio = `${r["Liq-Cuota"]}/${String(r[buscarClaveAnio(r)] || "").slice(-2)}`;
        const medidorCorto = r["Nro-Medidor"] ? `(M: ${r["Nro-Medidor"]})` : '(S/M)';
        return `${mesAnio} ${medidorCorto}`;
    });
    ultimoDatos = registrosIndiv.map(r => r.Consumo);
    
    dibujarGrafico(ultimoLabels, ultimoDatos);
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

function abrirMaxiGrafico() {
    if (!ultimoLabels || ultimoLabels.length === 0) return; 
    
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

    const ctxMaxi = document.getElementById('canvasGraficoMaxi').getContext('2d');
    if (miGraficoMaxi) miGraficoMaxi.destroy();

    const maxVal = Math.max(...ultimoDatos, 10);
    
    miGraficoMaxi = new Chart(ctxMaxi, {
        type: 'bar',
        data: {
            labels: ultimoLabels,
            datasets: [{
                label: 'Consumo Mensual (kWh)',
                data: ultimoDatos,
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
// ==========================================
// 7. ALTA DE NUEVAS MEDICIONES (CON ACCESO)
// ==========================================
const USUARIO_MEDICIONES = "computos";
const CLAVE_MEDICIONES = "computos27";
let sesionMedicionesAutorizada = false;

function mostrarVistaLoginMedicion() {
    const formLogin = document.getElementById('form-login-medicion');
    const formMedicion = document.getElementById('form-nueva-medicion');
    const subtitulo = document.getElementById('subtitulo-nueva-medicion');
    const errorMsg = document.getElementById('login-error');

    if (formLogin) {
        formLogin.reset();
        formLogin.style.display = 'block';
    }
    if (formMedicion) {
        formMedicion.style.display = 'none';
    }
    if (errorMsg) {
        errorMsg.style.display = 'none';
    }
    if (subtitulo) {
        subtitulo.innerText = "Ingresa tu usuario y contraseña para continuar";
    }
}

function mostrarVistaFormularioMedicion() {
    const formLogin = document.getElementById('form-login-medicion');
    const formMedicion = document.getElementById('form-nueva-medicion');
    const subtitulo = document.getElementById('subtitulo-nueva-medicion');

    if (formLogin) {
        formLogin.style.display = 'none';
    }
    if (formMedicion) {
        formMedicion.reset();
        formMedicion.style.display = 'block';
    }
    const anioInput = document.getElementById('nm-anio');
    if (anioInput) {
        anioInput.value = new Date().getFullYear();
    }
    if (subtitulo) {
        subtitulo.innerText = "Completa los datos o selecciona un Padrón para autocompletar";
    }
    poblarListaPadrones();
}

function validarLoginMedicion(event) {
    event.preventDefault();
    const usuario = String(document.getElementById('login-usuario').value || '').trim();
    const password = String(document.getElementById('login-password').value || '');
    const errorMsg = document.getElementById('login-error');

    if (usuario === USUARIO_MEDICIONES && password === CLAVE_MEDICIONES) {
        sesionMedicionesAutorizada = true;
        if (errorMsg) errorMsg.style.display = 'none';
        mostrarVistaFormularioMedicion();
    } else {
        sesionMedicionesAutorizada = false;
        if (errorMsg) errorMsg.style.display = 'block';
    }
}

function poblarListaPadrones() {
    const datalist = document.getElementById('lista-padrones');
    if (!datalist) return;
    const padrones = new Set();

    datosMedidores.forEach(f => {
        if (f.properties && f.properties.Cuenta) {
            padrones.add(String(f.properties.Cuenta).trim());
        }
    });
    todasLasLecturas.forEach(r => {
        if (r.Padron) {
            padrones.add(String(r.Padron).trim());
        }
    });

    datalist.innerHTML = '';
    Array.from(padrones).sort().forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        datalist.appendChild(opt);
    });
}

function abrirModalNuevaMedicion() {
    document.getElementById('modal-nueva-medicion').style.display = 'flex';
    if (sesionMedicionesAutorizada) {
        mostrarVistaFormularioMedicion();
    } else {
        mostrarVistaLoginMedicion();
    }
}

function cerrarModalNuevaMedicion() {
    document.getElementById('modal-nueva-medicion').style.display = 'none';
}

function obtenerUltimaLecturaPadron(padronStr) {
    return todasLasLecturas.find(r => String(r.Padron).trim() === padronStr) || null;
}

function autocompletarPorPadron() {
    const padronStr = String(document.getElementById('nm-padron').value || '').trim();
    if (!padronStr) return;

    const ultima = obtenerUltimaLecturaPadron(padronStr);
    const medidorObj = datosMedidores.find(f => f.properties && String(f.properties.Cuenta).trim() === padronStr);

    if (ultima) {
        document.getElementById('nm-ubicacion').value = ultima.Ubicacion || '';
        document.getElementById('nm-medidor').value = ultima["Nro-Medidor"] || '';
        document.getElementById('nm-fecha-ant').value = ultima.Fecha || '';
        const cuotaSig = parseInt(ultima["Liq-Cuota"], 10);
        if (!isNaN(cuotaSig)) {
            document.getElementById('nm-cuota').value = cuotaSig < 12 ? cuotaSig + 1 : 1;
        }
    } else if (medidorObj) {
        const p = medidorObj.properties;
        document.getElementById('nm-ubicacion').value = p.Domicilio || '';
        document.getElementById('nm-medidor').value = p.Medidor || '';
    }
}

function calcularConsumoSugerido() {
    const padronStr = String(document.getElementById('nm-padron').value || '').trim();
    const lecturaActual = parseFloat(document.getElementById('nm-lectura').value);
    const ultima = obtenerUltimaLecturaPadron(padronStr);

    if (ultima && !isNaN(lecturaActual) && ultima.Lectura !== undefined) {
        const lecturaAnterior = parseFloat(ultima.Lectura);
        if (!isNaN(lecturaAnterior)) {
            document.getElementById('nm-consumo').value = lecturaActual - lecturaAnterior;
        }
    }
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

function guardarNuevaMedicion(event) {
    event.preventDefault();
    if (!sesionMedicionesAutorizada) {
        mostrarVistaLoginMedicion();
        return;
    }

    const padronRaw = document.getElementById('nm-padron').value.trim();
    const padronNum = /^\d+$/.test(padronRaw) ? Number(padronRaw) : padronRaw;
    const anio = Number(document.getElementById('nm-anio').value);
    const cuota = Number(document.getElementById('nm-cuota').value);
    const lectura = Number(document.getElementById('nm-lectura').value);
    const consumo = Number(document.getElementById('nm-consumo').value);

    const medidorObj = datosMedidores.find(f => f.properties && String(f.properties.Cuenta).trim() === padronRaw);
    const esMuni = medidorObj && String(medidorObj.properties["Dep-Munic"] || "").toUpperCase() === "SI";

    const nuevaProp = {
        Padron: padronNum,
        Ubicacion: document.getElementById('nm-ubicacion').value.trim(),
        "Nro-Medidor": document.getElementById('nm-medidor').value.trim(),
        Fecha: document.getElementById('nm-fecha').value.trim(),
        "Liq-Año": anio,
        "Liq-Cuota": cuota,
        Lectura: lectura,
        Consumo: consumo,
        "Fecha Anterior": document.getElementById('nm-fecha-ant').value.trim()
    };

    if (esMuni) {
        nuevaProp["Dep-Munic"] = "SI";
    }

    todasLasLecturas.unshift(nuevaProp);
    refrescarSelectorPeriodos(cuota, anio);
    actualizarPuntosPorMes();
    descargarLecturasGeoJSON();
    cerrarModalNuevaMedicion();
}

window.abrirModalNuevaMedicion = abrirModalNuevaMedicion;
window.cerrarModalNuevaMedicion = cerrarModalNuevaMedicion;
window.validarLoginMedicion = validarLoginMedicion;
window.autocompletarPorPadron = autocompletarPorPadron;
window.calcularConsumoSugerido = calcularConsumoSugerido;
window.guardarNuevaMedicion = guardarNuevaMedicion;