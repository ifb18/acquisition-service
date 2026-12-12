const KUNNA_URL = process.env.KUNNA_URL || "https://api.kunna.io/openapi/measurements/query/data/aggregation";
const TOKEN = process.env.TOKEN;
const ALIAS = process.env.KUNNA_ALIAS || "6339651";

function getTimeRange(now = new Date()) {
    const targetDate = new Date(now);
    if (now.getHours() >= 23) {
        targetDate.setDate(targetDate.getDate() + 1);
    }
    targetDate.setHours(0, 0, 0, 0);

    const end = new Date(targetDate);
    end.setMilliseconds(-1);

    const start = new Date(targetDate);
    start.setDate(start.getDate() - 3);

    return {
        start,
        end,
        predictionDate: targetDate
    };
}

/**
 * Llama a Kunna con un rango [timeStart, timeEnd]
 * y devuelve el objeto { columns, values }.
 */
async function fetchKunna(timeStart, timeEnd) {
    const url = KUNNA_URL;

    const headers = {
        "Content-Type": "application/json",
        "x-token-open-api": TOKEN
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        filters: [
            { field: "magnitude", values: ["electricityfacility"] },
            { field: "device_id", values: [ALIAS] }
        ],
        aggregation: {
            operations: "sum",
            interval_minutes: 1440,
            group_by: "device_id"
        },
        options: {
            limit: 4000
        }
    };

    const response = await fetch(url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    const json = await response.json();
    const records = json?.data?.records;

    if (!Array.isArray(records)) {
        throw new Error("KUNNA_INVALID_RESULT");
    }

    const columns = records.length > 0 ? Object.keys(records[0]) : [];
    const values = records.map(row => columns.map(c => row[c]));

    return { columns, values };
}

function processMeasurements(data) {
    const { columns, values } = data;
    const timestampIdx = columns.indexOf("timestamp");
    const valueIdx = columns.indexOf("value");

    if (timestampIdx === -1 || valueIdx === -1) {
        throw new Error("KUNNA_MISSING_COLUMNS");
    }

    if (values.length !== 3) {
        throw new Error(
            "KUNNA_INVALID_MEASUREMENTS: se esperaban tres registros diarios"
        );
    }

    const measurements = values.map(row => {
        const timestamp = new Date(row[timestampIdx]);
        const consumption = Number(row[valueIdx]);

        if (!Number.isFinite(consumption) || !Number.isFinite(timestamp.getTime())) {
            throw new Error(
                "KUNNA_INVALID_MEASUREMENTS: fecha o consumo inválido"
            );
        }

        return { timestamp, consumption };
    });

    measurements.sort(
        (a, b) => b.timestamp.getTime() - a.timestamp.getTime()
    );

    return measurements;
}

function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getHours();
    const dia_semana = (predictionDate.getDay() + 6) % 7;
    const mes = predictionDate.getMonth() + 1;
    const dia_mes = predictionDate.getDate();

    return [
        consumo_t,
        consumo_t_1,
        consumo_t_2,
        hora,
        dia_semana,
        mes,
        dia_mes
    ];
}

async function acquireSample() {
    // TODO 1: Obtener los datos desde KUNNA.
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);

    // TODO 2: Procesar los datos recibidos.
    const measurements = processMeasurements(data);

    // TODO 3: Construir el vector de siete features.
    const features = buildFeatures(
        measurements,
        timeRange.predictionDate
    );

    return {
        source: "KUNNA",
        deviceId: ALIAS,
        magnitude: "electricityfacility",
        metric: "kWh",
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements: measurements,
        features: features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample
};
