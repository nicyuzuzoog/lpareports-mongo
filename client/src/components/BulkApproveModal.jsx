import { useState } from 'react';
import { api } from '../api/client.js';
import { useToast } from './Toast.jsx';
import Modal from './Modal.jsx';
import { REPORT_TYPES, TERMS, YEAR_OPTIONS, currentYear } from '../utils/constants.js';
import { reportTypeLabel, termLabel } from '../utils/format.js';

/**
 * Approve every report card in one class for a term/type in a single request.
 * Cards without assessment scores are skipped by the API.
 */
export default function BulkApproveModal({ show, onClose, classes = [], defaults = {}, onDone }) {
  const { show: toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    classId: defaults.classId || classes[0]?.id || '',
    type: defaults.type || 'TERM',
    term: defaults.term || 'TERM3',
    year: Number(defaults.year) || currentYear
  });

  const run = async (event) => {
    event.preventDefault();
    const className = classes.find((item) => item.id === form.classId)?.name || 'this class';
    const label = `${reportTypeLabel(form.type)}${form.type === 'ANNUAL' ? '' : ` ${termLabel(form.term)}`} ${form.year}`;
    if (
      !window.confirm(
        `Approve all ${label} reports for ${className}? Reports without scores will be skipped.`
      )
    ) {
      return;
    }

    setBusy(true);
    try {
      const result = await api.post('/reports/bulk-approve', {
        classId: form.classId,
        type: form.type,
        year: Number(form.year),
        ...(form.type !== 'ANNUAL' ? { term: form.term } : {})
      });
      toast(result.message);
      onClose?.();
      onDone?.();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      show={show}
      onClose={onClose}
      title="Approve a whole class"
      subtitle="Approves every report card in the selected class at once. Cards with no scores, or that are already approved, are skipped."
      footer={
        <>
          <button type="button" className="btn btn-outline-brand" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="bulk-approve-form" className="btn btn-accent" disabled={busy || !form.classId}>
            {busy ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-patch-check me-2" />}
            Approve class
          </button>
        </>
      }
    >
      <form id="bulk-approve-form" onSubmit={run} className="row g-3">
        <div className="col-12">
          <label className="form-label">Class *</label>
          <select
            className="form-select"
            value={form.classId}
            onChange={(event) => setForm((prev) => ({ ...prev, classId: event.target.value }))}
            required
          >
            {classes.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">Report type *</label>
          <select
            className="form-select"
            value={form.type}
            onChange={(event) => setForm((prev) => ({ ...prev, type: event.target.value }))}
          >
            {REPORT_TYPES.map((type) => (
              <option key={type.value} value={type.value}>{type.label}</option>
            ))}
          </select>
        </div>
        <div className="col-md-6">
          <label className="form-label">Year *</label>
          <select
            className="form-select"
            value={form.year}
            onChange={(event) => setForm((prev) => ({ ...prev, year: Number(event.target.value) }))}
          >
            {YEAR_OPTIONS.map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </div>
        {form.type !== 'ANNUAL' ? (
          <div className="col-12">
            <label className="form-label">Term *</label>
            <select
              className="form-select"
              value={form.term}
              onChange={(event) => setForm((prev) => ({ ...prev, term: event.target.value }))}
            >
              {TERMS.map((term) => (
                <option key={term.value} value={term.value}>{term.label}</option>
              ))}
            </select>
          </div>
        ) : (
          <div className="col-12">
            <div className="alert alert-info mb-0">
              <i className="bi bi-info-circle me-1" />
              Annual reports are approved from the three term results of each student.
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
