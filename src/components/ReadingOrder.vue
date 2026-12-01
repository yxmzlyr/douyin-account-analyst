<script setup lang="ts">
/**
 * 阅读顺序条：告诉用户这一页先看什么、再看什么。
 *
 * 之前每页都是几张并列的卡，谁先谁后全靠自己猜，看起来就"乱"。
 * 这里把顺序写死成 1-2-3，并且每一步都带判断标准（多少算异常），
 * 而不是只说"看这个"。
 */
export interface ReadStep {
  /** 这一步看哪一块 */
  label: string
  /** 看到什么算异常、异常了怎么办 */
  hint: string
}

defineProps<{ steps: ReadStep[]; note?: string }>()
</script>

<template>
  <section class="read-order">
    <div class="lead">
      <span class="lead-label">阅读顺序</span>
      <span v-if="note" class="lead-note">{{ note }}</span>
    </div>
    <ol class="steps">
      <li v-for="(s, i) in steps" :key="s.label" class="step">
        <span class="idx num">{{ String(i + 1).padStart(2, '0') }}</span>
        <span class="text">
          <span class="label">{{ s.label }}</span>
          <span class="hint">{{ s.hint }}</span>
        </span>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.read-order {
  display: flex;
  align-items: stretch;
  gap: 20px;
  padding: 12px 18px;
  border: 1px solid var(--line);
  border-left: 2px solid var(--ink);
  border-radius: 0 var(--radius) var(--radius) 0;
  background: var(--surface-2);
}

.lead {
  display: flex;
  flex-direction: column;
  gap: 3px;
  justify-content: center;
  flex: none;
  width: 96px;
  padding-right: 16px;
  border-right: 1px solid var(--line);
}

.lead-label {
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.16em;
  color: var(--ink);
  white-space: nowrap;
}

.lead-note {
  font-size: 10.5px;
  color: var(--muted);
  line-height: 1.5;
}

.steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  flex: 1;
  min-width: 0;
}

.step {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0 16px;
  border-right: 1px solid var(--line);
  min-width: 0;
}

.step:last-child {
  border-right: none;
  padding-right: 0;
}

.idx {
  font-size: 10.5px;
  color: var(--signal);
  padding-top: 2px;
  flex: none;
}

.text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.label {
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.45;
}

.hint {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.55;
}

@media (max-width: 1100px) {
  .read-order {
    flex-direction: column;
    gap: 12px;
  }

  .lead {
    flex-direction: row;
    align-items: baseline;
    gap: 10px;
    padding: 0 0 10px;
    border-right: none;
    border-bottom: 1px solid var(--line);
  }

  .lead-note {
    max-width: none;
  }

  .steps {
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .step {
    padding: 0;
    border-right: none;
  }
}
</style>
