import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";

////////////////////////////////////////////////////////////
//// Data //////////////////////////////////////////////////
////////////////////////////////////////////////////////////
const EVENT_TYPES = [
  "Drought",
  "Flooding",
  "Freeze",
  "Severe Storm",
  "Tropical Cyclone",
  "Wildfire",
  "Winter Storm",
];

const EVENT_COUNT_MAX = 20; // max size marker value should be adjusted manually according to the data
const EVENT_COUNT_TICK_FREQUENCY = 5; // size marker tick placement frequency
const STREAM_PADDING = 0.5; // stream padding in data value units
const ZERO_STREAM = 0.2; // because some types have sparse values, to make the streams visible for these values, zero values is converted to a small non-zero value

function processData(csv) {
  return csv.map((d) => {
    const year = +d["Year"];
    const values = EVENT_TYPES.reduce((acc, type) => {
      acc[type] = +d[`${type} Count`];
      return acc;
    }, {});
    return {
      year,
      values,
    };
  });
}

d3.csv("time-series-US-cost-1980-2024.csv").then((csv) => {
  const data = processData(csv);

  ////////////////////////////////////////////////////////////
  //// Setup /////////////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  let streams, timeline, width, height;

  const sizeMarkerWidth = 4;
  const sizeMarkerUnitHeight = 8;
  const sizeMarkerStrokeDasharray = `${
    EVENT_COUNT_TICK_FREQUENCY * sizeMarkerUnitHeight - 1
  } 1`;

  const marginTop = 24;
  const marginRight = 4;
  const marginBottom = 4;
  const marginLeft = 4;

  const color = d3
    .scaleOrdinal()
    .domain(EVENT_TYPES)
    .range(
      EVENT_TYPES.map(
        (type) => `var(--color-${type.toLowerCase().replaceAll(" ", "-")})`
      )
    );

  const z = d3
    .scaleLinear()
    .domain([0, EVENT_COUNT_MAX])
    .range([0, -EVENT_COUNT_MAX * sizeMarkerUnitHeight]);

  const container = d3.select("#vis").classed("vis", true);
  const svg = container.append("svg");
  const streamsG = svg.append("g").attr("class", "streams");
  const sizeMarkersG = svg.append("g").attr("class", "size-markers");
  const timeLabelsG = svg.append("g").attr("class", "time-labels");

  ////////////////////////////////////////////////////////////
  //// Initialization ////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function init() {
    colorLegend();
    sizeLegend();
    streams = stackStreams(); // Streams only concern about local positions, therefore they don't depend on the container dimension
    console.log({ streams });
    new ResizeObserver((entries) =>
      entries.forEach((entry) => resized(entry.contentRect))
    ).observe(container.node());
  }
  init();

  function resized(contentRect) {
    if (width === contentRect.width) return;
    width = contentRect.width;
    [timeline, height] = wrapTimeline(); // Timeline concerns about global positions, there it depends on the container dimension
    console.log({ timeline });
    svg
      .attr("width", width)
      .attr("height", height)
      .attr("viewBox", [0, 0, width, height]);
    renderStreams();
    renderSizeMarkers();
    renderTimeLabels();
  }

  ////////////////////////////////////////////////////////////
  //// Color Legend //////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function colorLegend() {
    d3.select("#colorLegend")
      .classed("swatches vis", true)
      .selectChildren()
      .data(EVENT_TYPES)
      .join("div")
      .attr("class", "swatch")
      .call((div) =>
        div
          .append("div")
          .attr("class", "swatch__swatch")
          .style("background-color", (d) => color(d))
      )
      .call((div) =>
        div
          .append("div")
          .attr("class", "swatch__label")
          .text((d) => d)
      );
  }

  ////////////////////////////////////////////////////////////
  //// Size Legend ///////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function sizeLegend() {
    const marginTop = 20;
    const marginRight = 2;
    const marginBottom = 2;
    const marginLeft = 2;
    const tickWidth = sizeMarkerWidth + 20;

    const ticks = d3.range(0, EVENT_COUNT_MAX + 1, EVENT_COUNT_TICK_FREQUENCY);
    ticks[0] = ZERO_STREAM;

    const width = marginLeft + marginRight + tickWidth * ticks.length;
    const boundedHeight = -z.range()[1];
    const height = marginTop + marginBottom + boundedHeight;

    const x = d3
      .scalePoint()
      .domain(ticks)
      .range([marginLeft, width - marginRight])
      .padding(0.5);

    const svg = d3
      .select("#sizeLegend")
      .classed("size-legend vis", true)
      .append("svg")
      .attr("width", width)
      .attr("height", height)
      .attr("viewBox", [0, -marginTop - boundedHeight / 2, width, height]);
    const g = svg
      .selectChildren()
      .data(ticks)
      .join("g")
      .attr("class", "size-tick")
      .attr("transform", (d) => `translate(${x(d)},0)`);
    g.append("line")
      .attr("class", "size-tick__bg")
      .attr("stroke-width", tickWidth)
      .attr("y1", (d) => -z(d) / 2)
      .attr("y2", (d) => z(d) / 2);
    g.filter((_, i) => i > 0)
      .append("line")
      .attr("class", "size-tick__marker")
      .attr("stroke", "currentColor")
      .attr("stroke-width", sizeMarkerWidth)
      .attr("stroke-dasharray", sizeMarkerStrokeDasharray)
      .attr("y1", (d) => -z(d) / 2)
      .attr("y2", (d) => z(d) / 2);
    g.append("text")
      .attr("fill", "currentColor")
      .attr("text-anchor", "middle")
      .attr("y", (d) => z(d) / 2 - 4)
      .text((d, i) => (i > 0 ? d : 0));
  }

  ////////////////////////////////////////////////////////////
  //// Stack Streams /////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function stackStreams() {
    const stack = d3
      .stack()
      .keys(EVENT_TYPES)
      .value((d, key) => d.values[key] || 0)
      .order(d3.stackOrderAscending)
      .offset(d3.stackOffsetNone);

    const stacked = stack(data).map((s) => ({
      key: s.key,
      values: s.slice().map((d, index) => ({
        index,
        year: d.data.year,
        key: s.key,
        value: d.data.values[s.key],
        stacked: d.slice(), // stacked contains stacked data values where 0 is the bottom of the stack
        yStacked: [0, 0], // yStacked contains stacked y local pixel values where 0 is the middle of the stack
      })),
    }));
    // Reference https://github.com/rawgraphs/rawgraphs-charts/blob/master/src/bumpchart/render.js
    for (let rowIndex = 0; rowIndex < stacked[0].values.length; rowIndex++) {
      // Get the values from each vertical stack
      const vStack = stacked.map((d) => d.values[rowIndex]);
      // Sort by size
      vStack.sort((a, b) => d3.ascending(a.value, b.value));
      let acc = 0;
      // Re-calculate positions
      vStack.forEach((d) => {
        const value = d.value || ZERO_STREAM;
        d.stacked[0] = acc;
        acc += value;
        d.stacked[1] = acc;
        if (value > 0) acc += STREAM_PADDING;
      });
      // Offset positions to center around zero
      const maxValue = d3.max(vStack, (d) => d.stacked[1]);
      const offset = maxValue / 2;
      vStack.forEach((d) => {
        d.yStacked[0] = z(d.stacked[0] - offset);
        d.yStacked[1] = z(d.stacked[1] - offset);
      });
    }
    return stacked;
  }

  ////////////////////////////////////////////////////////////
  //// Wrap Timeline /////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function wrapTimeline() {
    const paddingY = 40;
    const paddingXRatio = 0.2;
    const paddingXMin = 120;
    const paddingXMax = 200;
    const boundedWidth = width - marginLeft - marginRight;
    const paddingX = Math.min(
      Math.max(paddingXRatio * boundedWidth, paddingXMin),
      paddingXMax
    );

    const nColumnsMax = 10;
    const columnGapMin = 80;
    const columnsWidth = boundedWidth - paddingX * 2;
    const nColumns = Math.min(
      Math.floor(columnsWidth / columnGapMin) + 1,
      nColumnsMax
    );

    const timeline = streams[0].values
      .map((d) => d.year)
      .map((year, index) => ({
        index,
        year,
      }));

    let height = marginTop;

    d3.group(timeline, (d) => Math.floor(d.index / nColumns)).forEach(
      (group, row) => {
        // Get stacks from that row
        const rowStacks = group
          .map((d) => d.index)
          .map((i) => streams.map((d) => d.values[i]));

        // Get row height
        const rowTopHeight = d3.max(rowStacks, (s) =>
          d3.max(s, (d) => Math.abs(d.yStacked[1]))
        );
        const rowBottomHeight = d3.max(rowStacks, (s) =>
          d3.max(s, (d) => d.yStacked[0])
        );

        // Row y middle
        height += rowTopHeight;

        // Even rows flow from left to right
        // Odd rows flow from right to left
        const isOddRow = row % 2 === 1;
        const xRange = [marginLeft + paddingX, width - marginRight - paddingX];
        if (isOddRow) xRange.reverse();
        const x = d3.scalePoint().domain(d3.range(nColumns)).range(xRange);
        group.forEach((d, column) => {
          d.x = x(column);
          d.y = height;
          if (column === nColumns - 1) {
            if (isOddRow) {
              d.turn = "left";
            } else {
              d.turn = "right";
            }
          }
        });

        height += rowBottomHeight + paddingY;
      }
    );
    height -= paddingY;
    height += marginBottom;

    return [timeline, height];
  }

  ////////////////////////////////////////////////////////////
  //// Streams ///////////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function renderStreams() {
    streamsG
      .selectChildren()
      .data(streams, (d) => d.key)
      .join((enter) =>
        enter
          .append("path")
          .attr("class", "stream")
          .attr("fill", (d) => color(d.key))
      )
      .attr("d", (d) => streamArea(d.values));
  }

  // Reference: https://github.com/d3/d3-shape/blob/main/src/area.js
  function streamArea(values) {
    let i,
      j,
      k,
      defined = false;
    const n = values.length;
    const buffer = d3.pathRound(3);
    const output = new CurveStream(buffer);
    for (i = 0; i <= n; ++i) {
      if (!(i < n && (values[i].value !== null) === defined)) {
        if ((defined = !defined)) {
          j = i;
          output.areaStart();
          output.lineStart();
        } else {
          output.lineEnd();
          output.lineStart();
          for (k = i - 1; k >= j; --k) {
            output.point(values[k]);
          }
          output.lineEnd();
          output.areaEnd();
        }
      }
      if (defined) {
        output.point(values[i]);
      }
    }
    return buffer + "" || null;
  }

  // Reference: https://github.com/d3/d3-shape/blob/main/src/curve/bump.js
  class CurveStream {
    constructor(context) {
      this._context = context;
    }
    areaStart() {
      this._line = 0;
      this._edge = 1; // top: 1, bottom: 0
    }
    areaEnd() {
      this._line = NaN;
    }
    lineStart() {
      this._point = 0;
    }
    lineEnd() {
      if (this._line || (this._line !== 0 && this._point === 1))
        this._context.closePath();
      this._line = 1 - this._line;
      this._edge = 1 - this._edge;
    }
    point(d) {
      const turnDirection = turnDirectionAccessor(d, this._d);
      if (!!turnDirection) this._edge = 1 - this._edge;
      // const turnSize = turnSizeAccessor(d, this._d, this._edge, turnDirection);
      const x = xAccessor(d);
      const y = yAccessor(d, this._edge);
      switch (this._point) {
        case 0: {
          this._point = 1;
          if (this._line) this._context.lineTo(x, y);
          else this._context.moveTo(x, y);
          break;
        }
        case 1:
          this._point = 2; // falls through
        default: {
          if (!turnDirection) {
            this._context.bezierCurveTo(
              (this._x = (this._x + x) / 2),
              this._y,
              this._x,
              y,
              x,
              y
            );
          } else {
            const pullFactor = 1.2; // pull control point away from half delta y
            const r = (Math.abs(y - this._y) / 2) * pullFactor;
            this._context.bezierCurveTo(
              (this._x = turnDirection === "right" ? this._x + r : this._x - r),
              this._y,
              this._x,
              y,
              x,
              y
            );
          }
          break;
        }
      }
      this._x = x;
      this._y = y;
      this._d = d;
    }
  }

  function turnDirectionAccessor(curr, prev) {
    if (!prev) return undefined;
    if (curr.year > prev.year) {
      return timeline[prev.index].turn;
    } else if (curr.year < prev.year) {
      return timeline[curr.index].turn;
    } else {
      return undefined;
    }
  }

  // function turnSizeAccessor(curr, prev, edge, turnDirection) {
  //   if (!turnDirection) return undefined;
  //   if (curr.year > prev.year) {
  //     return edge ? "small" : "large";
  //   } else {
  //     return edge ? "large" : "small";
  //   }
  // }

  function xAccessor(d) {
    return timeline[d.index].x;
  }

  function yAccessor(d, edge) {
    return timeline[d.index].y + d.yStacked[edge];
  }

  ////////////////////////////////////////////////////////////
  //// Size Markers //////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function renderSizeMarkers() {
    sizeMarkersG
      .selectChildren()
      .data(timeline, (d) => d.year)
      .join((enter) => enter.append("g").attr("class", "size-marker__stack"))
      .attr("transform", (d) => `translate(${d.x},${d.y})`)
      .selectChildren()
      .data(
        (d) => streams.map((e) => e.values[d.index]),
        (d) => d.key
      )
      .join((enter) =>
        enter
          .append("line")
          .attr("class", "size-marker__line")
          .attr("stroke", "currentColor")
          .attr("stroke-width", sizeMarkerWidth)
          .attr("stroke-dasharray", sizeMarkerStrokeDasharray)
      )
      .attr("y1", (d) => d.yStacked[0])
      .attr("y2", (d) => d.yStacked[1]);
  }

  ////////////////////////////////////////////////////////////
  //// Time Labels ///////////////////////////////////////////
  ////////////////////////////////////////////////////////////
  function renderTimeLabels() {
    timeLabelsG
      .selectChildren()
      .data(timeline, (d) => d.year)
      .join((enter) =>
        enter
          .append("text")
          .attr("class", "time-label")
          .attr("fill", "currentColor")
          .attr("text-anchor", "middle")
          .text((d) => d.year)
      )
      .attr("x", (d) => d.x)
      .attr("y", (d) => {
        const vStack = streams.map((e) => e.values[d.index]);
        const yTop = d3.min(vStack, (e) => e.yStacked[1]);
        return d.y + yTop - 8;
      });
  }
});
