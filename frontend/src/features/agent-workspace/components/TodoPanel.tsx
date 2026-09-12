import type { AgentEvent } from '../types/agent';

interface Props {
  events: AgentEvent[];
}

/**
 * Shows todos/progress extracted from agent events.
 */
export function TodoPanel({ events }: Props) {
  // Every todo_update event carries the FULL todo list, so the naive flatMap
  // rendered each list N times (duplicate rows + React key collisions that
  // glitched the panel as the agent progressed). Keep the LAST occurrence of
  // each todo id — it holds the current done state.
  const todoById = new Map<string, { id: string; text: string; done: boolean }>();
  for (const ev of events) {
    for (const t of ev.todos || []) {
      if (t && t.id) todoById.set(t.id, t);
    }
  }
  const todos = Array.from(todoById.values());

  if (todos.length === 0) {
    return null;
  }

  const done = todos.filter((t) => t.done).length;

  return (
    <div className="aw-todo-panel" role="region" aria-label="Progress tracker">
      <div className="aw-todo-header">
        <span>&#9670; Progress</span>
        <span className="aw-todo-count">
          {done}/{todos.length}
        </span>
      </div>
      <div className="aw-todo-list" role="list">
        {todos.map((todo) => (
          <div key={todo.id} className={`aw-todo-item ${todo.done ? 'done' : ''}`} role="listitem">
            <span className="aw-todo-check" aria-hidden="true">
              {todo.done ? '\u2713' : '\u25CB'}
            </span>
            <span className="aw-todo-text">{todo.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
