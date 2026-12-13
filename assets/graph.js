(function (root) {
  'use strict';

  /**
   * 옵시디언 스타일의 Force-Directed 과제 연결망 캔버스 뷰어를 생성한다.
   * @param {HTMLCanvasElement} canvas
   * @param {object} data { nodes, edges }
   * @param {object} [opts] { onSelectNode, initialSelectedId }
   */
  function createTaskGraph(canvas, data, opts) {
    if (!canvas || !canvas.getContext) return null;
    const ctx = canvas.getContext('2d');
    const options = opts || {};

    let width = 800;
    let height = 540;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const nodes = (data.nodes || []).map((n, idx) => {
      const angle = (idx / Math.max(1, (data.nodes || []).length)) * Math.PI * 2;
      const radius = n.kind === 'goal' ? 90 : 180 + (idx % 4) * 35;
      return {
        ...n,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        r: n.kind === 'goal' ? 20 : Math.min(22, 11 + (n.degree || 0) * 2.2)
      };
    });

    const nodeById = {};
    nodes.forEach(n => { nodeById[n.id] = n; });

    const edges = (data.edges || []).filter(e => nodeById[e.source] && nodeById[e.target]);
    const adjacency = new Map();
    nodes.forEach(n => adjacency.set(n.id, new Set([n.id])));
    edges.forEach(e => {
      adjacency.get(e.source).add(e.target);
      adjacency.get(e.target).add(e.source);
    });

    let scale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let alpha = 1.0;
    let rafId = null;
    let destroyed = false;

    let hoveredNode = null;
    let selectedNode = options.initialSelectedId ? (nodeById['task:' + options.initialSelectedId] || nodeById[options.initialSelectedId] || null) : null;
    let dragNode = null;
    let isPanning = false;
    let panStart = { x: 0, y: 0 };
    let pointerDownPos = { x: 0, y: 0 };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(320, Math.floor(rect.width || canvas.parentElement.clientWidth || 800));
      height = Math.max(420, Math.floor(rect.height || 540));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function toWorld(sx, sy) {
      return {
        x: (sx - width / 2 - offsetX) / scale,
        y: (sy - height / 2 - offsetY) / scale
      };
    }

    function findNodeAt(wx, wy) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const dx = wx - n.x;
        const dy = wy - n.y;
        const hitR = n.r + 7;
        if (dx * dx + dy * dy <= hitR * hitR) return n;
      }
      return null;
    }

    function stepPhysics() {
      if (alpha < 0.015 && !dragNode) return;
      const kRepel = 2900;
      const kGravity = 0.018;

      // 반발력
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = 0.5; dy = 0.5; d2 = 0.5; }
          const dist = Math.sqrt(d2);
          const f = (kRepel / d2) * alpha;
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          if (a !== dragNode) { a.vx -= fx; a.vy -= fy; }
          if (b !== dragNode) { b.vx += fx; b.vy += fy; }
        }
      }

      // 스프링 인력
      for (const e of edges) {
        const a = nodeById[e.source];
        const b = nodeById[e.target];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetDist = e.kind === 'hierarchy' ? 115 : (e.isCrossMember ? 160 : 120);
        const strength = e.kind === 'hierarchy' ? 0.045 : 0.055;
        const force = (dist - targetDist) * strength * alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (a !== dragNode) { a.vx += fx; a.vy += fy; }
        if (b !== dragNode) { b.vx -= fx; b.vy -= fy; }
      }

      // 중심 끌어당김 & 감쇠
      for (const n of nodes) {
        if (n === dragNode) continue;
        n.vx += -n.x * kGravity * alpha;
        n.vy += -n.y * kGravity * alpha;
        n.vx *= 0.82;
        n.vy *= 0.82;
        n.x += n.vx;
        n.y += n.vy;
      }
      alpha *= 0.985;
    }

    function edgeColor(e) {
      if (e.kind === 'hierarchy') return '#cbd5e1';
      if (e.relation === '선행') return '#d88a18';
      if (e.relation === '데이터공유') return '#169b72';
      if (e.relation === '기술지원') return '#8b5cf6';
      return '#3867e8';
    }

    function drawArrow(x1, y1, x2, y2, rTarget, color, lw) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const tx = x2 - ux * (rTarget + 5);
      const ty = y2 - uy * (rTarget + 5);
      const size = 7;

      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - ux * size - uy * (size * 0.55), ty - uy * size + ux * (size * 0.55));
      ctx.lineTo(tx - ux * size + uy * (size * 0.55), ty - uy * size - ux * (size * 0.55));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      return { mx: (x1 + x2) / 2, my: (y1 + y2) / 2, lw };
    }

    function renderFrame() {
      if (destroyed) return;
      stepPhysics();

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
      ctx.scale(scale, scale);

      const focusNode = hoveredNode || selectedNode;
      const focusNeighbors = focusNode ? adjacency.get(focusNode.id) : null;

      // 1. 엣지 그리기
      for (const e of edges) {
        const a = nodeById[e.source];
        const b = nodeById[e.target];
        const isConnected = !focusNode || (e.source === focusNode.id || e.target === focusNode.id);
        ctx.save();
        ctx.globalAlpha = isConnected ? (e.kind === 'hierarchy' ? 0.55 : 0.9) : 0.1;

        const color = edgeColor(e);
        ctx.strokeStyle = color;
        ctx.lineWidth = e.kind === 'hierarchy' ? 1.2 : (e.isCrossMember ? 2.4 : 1.7);
        if (e.kind === 'hierarchy') ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        if (e.kind === 'link') {
          drawArrow(a.x, a.y, b.x, b.y, b.r, color, ctx.lineWidth);
          if (isConnected && (scale >= 0.7 || focusNode)) {
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            ctx.font = '600 10px Pretendard, "Noto Sans KR", sans-serif';
            ctx.fillStyle = '#0f172a';
            const label = e.relation + (e.isCrossMember ? '★' : '');
            const tw = ctx.measureText(label).width + 8;
            ctx.fillStyle = 'rgba(255,255,255,0.9)';
            ctx.fillRect(mx - tw / 2, my - 8, tw, 15);
            ctx.fillStyle = color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, mx, my);
          }
        }
        ctx.restore();
      }

      // 2. 노드 그리기
      for (const n of nodes) {
        const isFocus = !focusNode || focusNeighbors.has(n.id);
        const isSelected = selectedNode && selectedNode.id === n.id;
        ctx.save();
        ctx.globalAlpha = isFocus ? 1 : 0.16;

        if (n.kind === 'goal') {
          const w = 32;
          const h = 24;
          ctx.fillStyle = '#17233d';
          ctx.strokeStyle = isSelected ? '#7ea1ff' : (n.color || '#3867e8');
          ctx.lineWidth = isSelected ? 3.2 : 2.2;
          ctx.beginPath();
          ctx.roundRect(n.x - w / 2, n.y - h / 2, w, h, 7);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#fff';
          ctx.font = '700 10px Pretendard, "Noto Sans KR", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('목표', n.x, n.y);
        } else {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fillStyle = n.color || '#3867e8';
          ctx.fill();

          ctx.lineWidth = isSelected ? 3.5 : (n.status === '완료' ? 2.5 : 1.5);
          ctx.strokeStyle = isSelected ? '#0f172a' : (n.status === '지연' ? '#d64d58' : '#ffffff');
          ctx.stroke();

          // 내부 연결 수 배지
          if (n.degree > 0) {
            ctx.fillStyle = '#fff';
            ctx.font = '800 10px Pretendard, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(n.degree), n.x, n.y);
          }
        }

        // 라벨
        const shortTitle = n.title.length > 16 ? n.title.slice(0, 15) + '…' : n.title;
        ctx.font = (n.kind === 'goal' ? '800 11.5px' : '700 11px') + ' Pretendard, "Noto Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#172033';
        ctx.fillText(shortTitle, n.x, n.y + n.r + 5);
        if (n.kind === 'task') {
          ctx.font = '600 9.5px Pretendard, "Noto Sans KR", sans-serif';
          ctx.fillStyle = '#64748b';
          ctx.fillText(n.owner + ' · ' + n.status, n.x, n.y + n.r + 19);
        }

        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    }

    // 마우스 이벤트
    function getLocalPos(ev) {
      const r = canvas.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    }

    function onMouseDown(ev) {
      const pos = getLocalPos(ev);
      pointerDownPos = pos;
      const w = toWorld(pos.x, pos.y);
      const hit = findNodeAt(w.x, w.y);
      if (hit) {
        dragNode = hit;
        alpha = Math.max(alpha, 0.35);
      } else {
        isPanning = true;
        panStart = { x: pos.x - offsetX, y: pos.y - offsetY };
      }
    }

    function onMouseMove(ev) {
      const pos = getLocalPos(ev);
      if (dragNode) {
        const w = toWorld(pos.x, pos.y);
        dragNode.x = w.x;
        dragNode.y = w.y;
        dragNode.vx = 0;
        dragNode.vy = 0;
        alpha = Math.max(alpha, 0.25);
        return;
      }
      if (isPanning) {
        offsetX = pos.x - panStart.x;
        offsetY = pos.y - panStart.y;
        return;
      }
      const w = toWorld(pos.x, pos.y);
      hoveredNode = findNodeAt(w.x, w.y);
      canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
    }

    function onMouseUp(ev) {
      const pos = getLocalPos(ev);
      const moved = Math.hypot(pos.x - pointerDownPos.x, pos.y - pointerDownPos.y);
      if (moved < 5) {
        const w = toWorld(pos.x, pos.y);
        const hit = findNodeAt(w.x, w.y);
        selectedNode = hit;
        if (typeof options.onSelectNode === 'function') options.onSelectNode(hit);
      }
      dragNode = null;
      isPanning = false;
    }

    function onWheel(ev) {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.1 : 0.9;
      scale = Math.max(0.35, Math.min(2.4, scale * factor));
    }

    function onResize() { resize(); }

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);

    resize();
    renderFrame();

    return {
      reheat() { alpha = 1.0; },
      fitView() { scale = 1; offsetX = 0; offsetY = 0; },
      selectByRawId(rawId) {
        selectedNode = nodeById['task:' + rawId] || nodeById['goal:' + rawId] || null;
        if (typeof options.onSelectNode === 'function') options.onSelectNode(selectedNode);
      },
      destroy() {
        destroyed = true;
        if (rafId) cancelAnimationFrame(rafId);
        canvas.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        canvas.removeEventListener('wheel', onWheel);
        window.removeEventListener('resize', onResize);
      }
    };
  }

  root.SmartWorkGraph = { createTaskGraph };
}(typeof globalThis !== 'undefined' ? globalThis : this));
