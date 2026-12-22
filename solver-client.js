(function (globalScope) {
  "use strict";

  const DIRECTION_ORDER = ["U", "D", "L", "R"];
  const DIRECTION_VECTORS = {
    U: [-1, 0],
    D: [1, 0],
    L: [0, -1],
    R: [0, 1],
  };

  const STATE_BASE = 64;

  function computeStarThresholds(optimalMoves) {
    return {
      three_star: optimalMoves,
      two_star: optimalMoves + Math.max(2, Math.ceil(optimalMoves * 0.35)),
    };
  }

  function buildWallMask(rows, cols, walls) {
    const mask = new Uint8Array(rows * cols);
    if (Array.isArray(walls)) {
      for (let i = 0; i < walls.length; i += 1) {
        const [wr, wc] = walls[i];
        if (wr >= 0 && wr < rows && wc >= 0 && wc < cols) {
          mask[wr * cols + wc] = 1;
        }
      }
    }
    return mask;
  }

  function computeDestination(level, tilesObj, symbol, direction) {
    const vec = DIRECTION_VECTORS[direction];
    if (!vec) {
      throw new Error(`Invalid direction: ${direction}`);
    }
    const startPos = tilesObj[symbol];
    if (!startPos) {
      throw new Error(`Unknown symbol: ${symbol}`);
    }

    const rows = level.rows;
    const cols = level.cols;
    const wallMask = buildWallMask(rows, cols, level.walls);
    const occupied = new Uint8Array(rows * cols);

    for (const [otherSym, [or, oc]] of Object.entries(tilesObj)) {
      if (otherSym !== symbol && or >= 0 && or < rows && oc >= 0 && oc < cols) {
        occupied[or * cols + oc] = 1;
      }
    }

    const [dr, dc] = vec;
    let r = startPos[0];
    let c = startPos[1];

    const isFree = (nr, nc) => {
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) return false;
      const idx = nr * cols + nc;
      return wallMask[idx] === 0 && occupied[idx] === 0;
    };

    if (level.slide_mode === "single_step") {
      if (isFree(r + dr, c + dc)) {
        r += dr;
        c += dc;
      }
    } else {
      while (isFree(r + dr, c + dc)) {
        r += dr;
        c += dc;
      }
    }

    return [r, c];
  }

  function encodeCoords(coords, numSymbols, cols) {
    let key = 0;
    for (let i = 0; i < numSymbols; i += 1) {
      const cell = coords[i * 2] * cols + coords[i * 2 + 1];
      key = key * STATE_BASE + cell;
    }
    return key;
  }

  function encodeCells(cells, numSymbols) {
    let key = 0;
    for (let i = 0; i < numSymbols; i += 1) {
      key = key * STATE_BASE + cells[i];
    }
    return key;
  }

  function decodeCells(key, numSymbols, out) {
    let cursor = key;
    for (let i = numSymbols - 1; i >= 0; i -= 1) {
      out[i] = cursor % STATE_BASE;
      cursor = (cursor - out[i]) / STATE_BASE;
    }
    return out;
  }

  function computeHeuristic(cells, goalRows, goalCols, cols, numSymbols, isSingleStep) {
    let total = 0;
    if (isSingleStep) {
      for (let i = 0; i < numSymbols; i += 1) {
        const cell = cells[i];
        const r = Math.floor(cell / cols);
        const c = cell % cols;
        total += Math.abs(r - goalRows[i]) + Math.abs(c - goalCols[i]);
      }
      return total;
    }

    for (let i = 0; i < numSymbols; i += 1) {
      const cell = cells[i];
      const r = Math.floor(cell / cols);
      const c = cell % cols;
      const dr = r !== goalRows[i];
      const dc = c !== goalCols[i];
      if (dr && dc) {
        total += 2;
      } else if (dr || dc) {
        total += 1;
      }
    }
    return total;
  }

  function reconstructPath(parentMap, endKey, symbols, cols) {
    const path = [];
    let cursor = endKey;
    while (parentMap.has(cursor)) {
      const rec = parentMap.get(cursor);
      path.push({
        symbol: symbols[rec.symIdx],
        direction: DIRECTION_ORDER[rec.dirIdx],
        from_pos: [Math.floor(rec.fromCell / cols), rec.fromCell % cols],
        to_pos: [Math.floor(rec.toCell / cols), rec.toCell % cols],
      });
      cursor = rec.prevKey;
    }
    path.reverse();
    return path;
  }

  function solveLevel(level, startTiles = null, maxStates = 250000) {
    const rows = level.rows;
    const cols = level.cols;
    const boardSize = rows * cols;
    const isSingleStep = level.slide_mode === "single_step";
    const symbols = Object.keys(level.tiles).sort();
    const numSymbols = symbols.length;

    const sourceTiles = startTiles || level.tiles;
    const startCells = new Int32Array(numSymbols);
    const goalCells = new Int32Array(numSymbols);
    const goalRows = new Int32Array(numSymbols);
    const goalCols = new Int32Array(numSymbols);

    for (let i = 0; i < numSymbols; i += 1) {
      const sym = symbols[i];
      const [sr, sc] = sourceTiles[sym];
      const [tr, tc] = level.targets[sym];
      startCells[i] = sr * cols + sc;
      goalCells[i] = tr * cols + tc;
      goalRows[i] = tr;
      goalCols[i] = tc;
    }

    const startKey = encodeCells(startCells, numSymbols);
    const goalKey = encodeCells(goalCells, numSymbols);

    if (startKey === goalKey) {
      return {
        solvable: true,
        optimal_moves: 0,
        path: [],
        states_explored: 1,
        truncated: false,
      };
    }

    const wallMask = buildWallMask(rows, cols, level.walls);
    const occupied = new Uint8Array(boardSize);
    const currCells = new Int32Array(numSymbols);
    const nextCells = new Int32Array(numSymbols);

    const h0 = computeHeuristic(startCells, goalRows, goalCols, cols, numSymbols, isSingleStep);
    const buckets = new Map();
    buckets.set(h0, { items: [0, startKey], head: 0 });
    let minF = h0;

    const gScore = new Map();
    gScore.set(startKey, 0);
    const parentMap = new Map();

    const dirDr = [-1, 1, 0, 0];
    const dirDc = [0, 0, -1, 1];

    while (buckets.size > 0) {
      while (!buckets.has(minF)) {
        minF += 1;
      }
      const bucket = buckets.get(minF);
      const g = bucket.items[bucket.head];
      const currKey = bucket.items[bucket.head + 1];
      bucket.head += 2;
      if (bucket.head >= bucket.items.length) {
        buckets.delete(minF);
      }

      if (g > gScore.get(currKey)) {
        continue;
      }

      if (currKey === goalKey) {
        const path = reconstructPath(parentMap, currKey, symbols, cols);
        return {
          solvable: true,
          optimal_moves: path.length,
          path,
          states_explored: gScore.size,
          truncated: false,
        };
      }

      decodeCells(currKey, numSymbols, currCells);
      occupied.fill(0);
      for (let i = 0; i < numSymbols; i += 1) {
        occupied[currCells[i]] = 1;
        nextCells[i] = currCells[i];
      }

      const nextG = g + 1;

      for (let symIdx = 0; symIdx < numSymbols; symIdx += 1) {
        const fromCell = currCells[symIdx];
        const startR = Math.floor(fromCell / cols);
        const startC = fromCell % cols;
        occupied[fromCell] = 0;

        for (let dirIdx = 0; dirIdx < 4; dirIdx += 1) {
          const dr = dirDr[dirIdx];
          const dc = dirDc[dirIdx];
          let r = startR;
          let c = startC;

          if (isSingleStep) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
              const nCell = nr * cols + nc;
              if (wallMask[nCell] === 0 && occupied[nCell] === 0) {
                r = nr;
                c = nc;
              }
            }
          } else {
            while (true) {
              const nr = r + dr;
              const nc = c + dc;
              if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) break;
              const nCell = nr * cols + nc;
              if (wallMask[nCell] !== 0 || occupied[nCell] !== 0) break;
              r = nr;
              c = nc;
            }
          }

          const toCell = r * cols + c;
          if (toCell === fromCell) {
            continue;
          }

          nextCells[symIdx] = toCell;
          const nextKey = encodeCells(nextCells, numSymbols);
          const prevBest = gScore.get(nextKey);
          if (prevBest !== undefined && nextG >= prevBest) {
            continue;
          }

          gScore.set(nextKey, nextG);
          parentMap.set(nextKey, {
            prevKey: currKey,
            symIdx,
            dirIdx,
            fromCell,
            toCell,
          });

          if (gScore.size >= maxStates) {
            return {
              solvable: false,
              optimal_moves: null,
              path: [],
              states_explored: gScore.size,
              truncated: true,
            };
          }

          const h = computeHeuristic(nextCells, goalRows, goalCols, cols, numSymbols, isSingleStep);
          const f = nextG + h;
          let targetBucket = buckets.get(f);
          if (targetBucket) {
            targetBucket.items.push(nextG, nextKey);
          } else {
            buckets.set(f, { items: [nextG, nextKey], head: 0 });
          }
          if (f < minF) {
            minF = f;
          }
        }

        nextCells[symIdx] = fromCell;
        occupied[fromCell] = 1;
      }
    }

    return {
      solvable: false,
      optimal_moves: null,
      path: [],
      states_explored: gScore.size,
      truncated: false,
    };
  }

  function getHint(level, currentTiles, maxStates = 250000) {
    const symbols = Object.keys(level.tiles).sort();
    const solved = symbols.every((sym) => {
      const pos = currentTiles[sym];
      const tgt = level.targets[sym];
      return pos && tgt && pos[0] === tgt[0] && pos[1] === tgt[1];
    });

    if (solved) {
      return {
        solvable: true,
        solved: true,
        next_move: null,
        remaining_moves: 0,
        truncated: false,
      };
    }

    const result = solveLevel(level, currentTiles, maxStates);
    return {
      solvable: result.solvable,
      solved: false,
      next_move: result.path.length > 0 ? result.path[0] : null,
      remaining_moves: result.optimal_moves,
      truncated: result.truncated,
    };
  }

  function enrichLevel(levelDict) {
    let optimal = levelDict.optimal_moves;
    if (typeof optimal !== "number") {
      const result = solveLevel(levelDict);
      optimal = result.optimal_moves;
    }
    const thresholds =
      typeof optimal === "number"
        ? computeStarThresholds(optimal)
        : { three_star: 0, two_star: 0 };

    return {
      ...levelDict,
      optimal_moves: optimal,
      par_moves: levelDict.par_moves !== undefined && levelDict.par_moves !== null ? levelDict.par_moves : optimal,
      star_thresholds: thresholds,
    };
  }

  const api = {
    DIRECTION_VECTORS,
    computeStarThresholds,
    computeDestination,
    solveLevel,
    getHint,
    enrichLevel,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.SymbolSlideSolver = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
