
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export function SortableSegment({ id, segment, onReverse }) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
    } = useSortable({ id });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <div
            ref={setNodeRef}
            style={{
                ...style,
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                padding: '12px',
            }}
            className="segment-item"
        >
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
            }}>
                {/* Mâner separat pentru drag-and-drop */}
                <button
                    type="button"
                    {...attributes}
                    {...listeners}
                    title="Trage pentru a schimba ordinea"
                    style={{
                        cursor: 'grab',
                        touchAction: 'none',
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        fontSize: '1.2rem',
                        padding: '2px 6px',
                    }}
                >
                    ⠿
                </button>

                <div style={{ flex: 1 }}>
                    <strong>Segment {segment.index || id}</strong>
                    <div style={{
                        fontSize: '0.8rem',
                        color: 'var(--text-muted)',
                        marginTop: '3px',
                    }}>
                        {segment.coordinates.length} puncte GPS
                    </div>
                </div>

                <button
                    type="button"
                    onClick={onReverse}
                    title="Inversează ordinea punctelor GPS"
                    style={{
                        border: '1px solid var(--accent)',
                        background: 'transparent',
                        color: 'var(--accent)',
                        borderRadius: '7px',
                        padding: '7px 10px',
                        cursor: 'pointer',
                        fontSize: '0.8rem',
                        whiteSpace: 'nowrap',
                    }}
                >
                    ↔ Inversează
                </button>
            </div>

            {/* Indicator vizual al sensului coordonatelor */}
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                fontSize: '0.75rem',
                color: segment.directionReversed
                    ? '#e6a84a'
                    : 'var(--text-muted)',
                padding: '5px',
                background: 'rgba(128,128,128,0.08)',
                borderRadius: '5px',
            }}>
                <span>START</span>
                <strong style={{ fontSize: '1rem' }}>
                    {segment.directionReversed ? '←' : '→'}
                </strong>
                <span>FINAL</span>
                {segment.directionReversed && (
                    <span>(inversat)</span>
                )}
            </div>
        </div>
    );
}
