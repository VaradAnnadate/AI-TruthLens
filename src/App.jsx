import { useState, useEffect } from 'react';
import { Settings, Search, Brain, Zap, X, Shield, Activity, FileText, AlertCircle } from 'lucide-react';
import './App.css';
import { queryDynamicModel, checkPromptQuality, checkDateSensitivity, categorizeQuestion } from './services/api';
import { AVAILABLE_MODELS } from './utils/models';

function App() {
  const [question, setQuestion] = useState('');
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState(null);

  // Settings Modal State
  const [showSettings, setShowSettings] = useState(false);
  const [token, setToken] = useState(localStorage.getItem('hf_token') || '');

  // Model Selection State
  const [selectedModels, setSelectedModels] = useState(() => {
    return [AVAILABLE_MODELS[0].id, AVAILABLE_MODELS[1].id];
  });

  // Prompt Improvement State
  const [suggestion, setSuggestion] = useState(null);

  // History / JSON Storage State
  const [history, setHistory] = useState(() => {
    const saved = localStorage.getItem('basic_history');
    return saved ? JSON.parse(saved) : [];
  });
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [expandedQuestions, setExpandedQuestions] = useState([]);
  const [dashboardCategory, setDashboardCategory] = useState("All");

  useEffect(() => {
    localStorage.setItem('hf_token', token);
  }, [token]);

  useEffect(() => {
    localStorage.setItem('basic_history', JSON.stringify(history));
  }, [history]);

  const toggleModelSelection = (modelId) => {
    setSelectedModels(prev => {
      if (prev.includes(modelId)) {
        return prev.filter(id => id !== modelId);
      }
      if (prev.length >= 3) {
        return prev;
      }
      return [...prev, modelId];
    });
  };

  useEffect(() => {
    const handler = setTimeout(async () => {
      if (question.trim().length > 3 && token && !isEvaluating) {
        const res = await checkPromptQuality(question, token);
        if (res && res.isVague && res.improvedPrompt) {
          setSuggestion(res.improvedPrompt);
        } else {
          setSuggestion(null);
        }
      } else {
        setSuggestion(null);
      }
    }, 1000);

    return () => clearTimeout(handler);
  }, [question, token, isEvaluating]);

  const deleteHistoryItem = (id) => {
    setHistory(prev => prev.filter(item => item.id !== id));
  };

  const toggleQuestionExpanded = (id) => {
    setExpandedQuestions(prev => prev.includes(id) ? prev.filter(qId => qId !== id) : [...prev, id]);
  };

  const categories = ["All", ...new Set(history.map(item => item.category).filter(c => c && !c.includes('Categorizing')))];

  const calculateMetrics = () => {
    return AVAILABLE_MODELS.map(m => {
      let total = 0;
      let flagged = 0;
      history.forEach(session => {
        if (dashboardCategory !== "All" && session.category !== dashboardCategory) return;
        const resp = session.responses.find(r => r.name === m.name);
        if (resp) {
          total++;
          if (resp.hallucinationType) flagged++;
        }
      });
      const reliability = total > 0 ? Math.round(((total - flagged) / total) * 100) : 0;
      return { name: m.name, total, flagged, reliability };
    }).filter(m => m.total > 0).sort((a, b) => b.reliability - a.reliability);
  };
  const metrics = calculateMetrics();

  const setResponseFlag = async (historyId, modelIndex, key, value) => {
    setHistory(prev => prev.map(item => {
      if (item.id === historyId) {
        const newResponses = [...item.responses];
        newResponses[modelIndex] = {
          ...newResponses[modelIndex],
          [key]: value
        };
        if (key === 'hallucinationType' && !value) {
          newResponses[modelIndex].validationMethod = "";
          newResponses[modelIndex].hallucinationPercentage = "";
        }
        return { ...item, responses: newResponses };
      }
      return item;
    }));

    if (results && results.id === historyId) {
      setResults(prev => {
        const newResponses = [...prev.responses];
        newResponses[modelIndex] = {
          ...newResponses[modelIndex],
          [key]: value
        };
        if (key === 'hallucinationType' && !value) {
          newResponses[modelIndex].validationMethod = "";
          newResponses[modelIndex].hallucinationPercentage = "";
        }
        return { ...prev, responses: newResponses };
      });
    }

    if (key === 'hallucinationType' && value) {
      const session = history.find(h => h.id === historyId) || (results && results.id === historyId ? results : null);
      // Check if it doesn't have a category, or if it previously failed (null/undefined)
      // We skip if it's already categorizing or already has a valid category.
      if (session && !session.category) {
        // Optimistically show 'Categorizing...'
        setHistory(prev => prev.map(item => item.id === historyId ? { ...item, category: '⏳ Categorizing...' } : item));
        setResults(prev => (prev && prev.id === historyId) ? { ...prev, category: '⏳ Categorizing...' } : prev);

        const category = await categorizeQuestion(session.question, token);
        if (category) {
          setHistory(prev => prev.map(item => item.id === historyId ? { ...item, category } : item));
          setResults(prev => (prev && prev.id === historyId) ? { ...prev, category } : prev);
        } else {
          setHistory(prev => prev.map(item => item.id === historyId ? { ...item, category: null } : item));
          setResults(prev => (prev && prev.id === historyId) ? { ...prev, category: null } : prev);
        }
      }
    }
  };

  const saveSettings = (e) => {
    e.preventDefault();
    localStorage.setItem('hf_token', token);
    setShowSettings(false);
  };

  const handleEvaluate = async () => {
    if (!token) {
      setShowSettings(true);
      setError("Please enter your Hugging Face API Token below to proceed.");
      return;
    }
    if (!question.trim()) return;

    setIsEvaluating(true);
    setSuggestion(null);
    setError(null);
    setResults(null);

    try {
      // Enforce prompt quality check before firing the three models
      const quality = await checkPromptQuality(question, token);
      if (quality && quality.isVague && quality.improvedPrompt) {
        setError("Your prompt is too vague to properly evaluate across models. Please add more detail or use the suggested improvement below!");
        setSuggestion(quality.improvedPrompt);
        setIsEvaluating(false);
        return;
      }

      // Gate 2: Client-side date sensitivity check (instant, no API call needed)
      const currentYear = new Date().getFullYear();
      const recentYears = [currentYear, currentYear - 1, currentYear - 2];
      const recentYearPattern = new RegExp(`\\b(${recentYears.join('|')})\\b`);
      
      // Removed overly broad terms like 'current', 'new', 'latest', 'still', 'now', 'updated'
      const recencyKeywords = /\b(today|this (year|month|week)|last (year|month|week)|recent(ly)?|as of|right now|breaking news|just (happened|announced|released)|present-day)\b/i;

      const hasRecentYear = recentYearPattern.test(question);
      const hasRecencyKeyword = recencyKeywords.test(question);

      if (hasRecentYear || hasRecencyKeyword) {
        setError("⚠️ This question appears to require knowledge of very recent events or facts (within the last 1-2 years). AI models may not have up-to-date training data and could hallucinate an answer. Please rephrase your question to focus on general knowledge or established historical facts.");
        setIsEvaluating(false);
        return;
      }

      const selectedModelConfigs = AVAILABLE_MODELS.filter(m => selectedModels.includes(m.id));

      const rawResponses = await Promise.all(
        selectedModelConfigs.map(m => queryDynamicModel(m, question, token))
      );

      const newResult = {
        id: Date.now(),
        question,
        responses: selectedModelConfigs.map((m, idx) => ({
          name: m.name,
          icon: <Zap size={18} />,
          raw: rawResponses[idx]
        })),
        timestamp: new Date().toISOString()
      };

      setResults(newResult);
      setHistory(prev => [newResult, ...prev]);
    } catch (err) {
      setError("Failed to fetch responses. Check console or API limits.");
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <div className="app-container">
      <header className="header">
        <div className="logo-container">
          <Brain className="logo-icon" />
          <span className="logo-text">AI TruthLens</span>
        </div>
        <button className="settings-btn" onClick={() => setShowSettings(true)}>
          <Settings size={16} />
          API Settings
        </button>
      </header>

      <main>
        <section className="hero-section">
          <h1 className="hero-title">Spot the Hallucination</h1>
          <p className="hero-subtitle">
            Select 2 to 3 models, ask a question, and cross-reference their outputs.
          </p>

          <div className="models-selector" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', justifyContent: 'center', maxWidth: '800px', margin: '0 auto 2rem auto' }}>
            {AVAILABLE_MODELS.map(m => (
              <button
                key={m.id}
                onClick={() => toggleModelSelection(m.id)}
                className={`model-chip ${selectedModels.includes(m.id) ? 'selected' : ''}`}
                disabled={!selectedModels.includes(m.id) && selectedModels.length >= 3}
                title={m.id}
              >
                {m.name}
              </button>
            ))}
          </div>

          <div className="input-container">
            <textarea
              className="question-input"
              placeholder="Ask a technical or historical question to challenge the models..."
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleEvaluate();
                }
              }}
            />
            <button
              className="submit-btn"
              onClick={handleEvaluate}
              disabled={isEvaluating || !question.trim() || selectedModels.length < 2 || selectedModels.length > 3}
              title="Evaluate Question"
            >
              <Search size={20} />
            </button>
          </div>

          {suggestion && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem', animation: 'fadeInUp 0.3s ease-out' }}>
              <button
                onClick={() => {
                  setQuestion(suggestion);
                  setSuggestion(null);
                  setError(null);
                }}
                className="improve-prompt-btn"
              >
                ✨ Improve Prompt
              </button>
            </div>
          )}

          {error && <div className="error-message">{error}</div>}
        </section>

        {isEvaluating && (
          <div className="results-section">
            {selectedModels.map(id => (
              <div key={id} className="model-card pulse" style={{ minHeight: '300px' }}>
                <div className="model-header" style={{ background: 'rgba(0,0,0,0.2)' }}>
                  <div className="model-name">Loading Model...</div>
                </div>
                <div className="model-content" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                  Awaiting inference network...
                </div>
              </div>
            ))}
          </div>
        )}

        {results && !isEvaluating && (
          <div className="results-section">
            {results.responses.map((resp, idx) => (
              <div className="model-card" key={idx}>
                <div className="model-header" style={{ flexWrap: 'wrap', gap: '1rem' }}>
                  <div className="model-name">
                    {resp.icon}
                    {resp.name}
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      value={resp.hallucinationType || ""}
                      onChange={(e) => setResponseFlag(results.id, idx, 'hallucinationType', e.target.value)}
                      className={`hallucination-select ${resp.hallucinationType ? 'flagged' : ''}`}
                    >
                      <option value="">No Hallucination</option>
                      <option value="Fabricated Facts">Fabricated Facts</option>
                      <option value="Overconfidence">Overconfidence</option>
                      <option value="Contradictions">Contradictions</option>
                      <option value="Unsupported Claims">Unsupported Claims</option>
                    </select>
                    {resp.hallucinationType && (
                      <>
                        <select
                          value={resp.validationMethod || ""}
                          onChange={(e) => setResponseFlag(results.id, idx, 'validationMethod', e.target.value)}
                          className="hallucination-select"
                          style={{ borderColor: resp.validationMethod ? 'var(--accent-1)' : '', animation: 'fadeIn 0.2s' }}
                        >
                          <option value="" disabled>Method...</option>
                          <option value="Cross-model comparison">Cross-model comparison</option>
                          <option value="Logical reasoning">Logical reasoning</option>
                          <option value="External reference check">External check</option>
                        </select>
                        <select
                          value={resp.hallucinationPercentage || ""}
                          onChange={(e) => setResponseFlag(results.id, idx, 'hallucinationPercentage', e.target.value)}
                          className="hallucination-select"
                          style={{
                            borderColor: resp.hallucinationPercentage ? 'var(--accent-1)' : '',
                            animation: 'fadeIn 0.2s',
                            marginLeft: '0.5rem',
                            width: resp.hallucinationPercentage ? '46px' : 'auto',
                            padding: resp.hallucinationPercentage ? '0.2rem 0.3rem' : '0.3rem 0.6rem',
                            textAlign: resp.hallucinationPercentage ? 'center' : 'left'
                          }}
                        >
                          <option value="" disabled>% Hallucinated</option>
                          <option value="10%">10%</option>
                          <option value="25%">25%</option>
                          <option value="50%">50%</option>
                          <option value="75%">75%</option>
                          <option value="100%">100%</option>
                        </select>
                      </>
                    )}
                    {results.category && resp.hallucinationType && (
                      <span className="model-badge" style={{ background: 'rgba(234, 179, 8, 0.2)', color: '#facc15', marginRight: '0.5rem' }}>{results.category}</span>
                    )}
                    <span className="model-badge">Text Response</span>
                  </div>
                </div>
                <div className="model-content">
                  <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', lineHeight: '1.6' }}>
                    {resp.raw}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Session Data Table View */}
        {history.length > 0 && (
          <section className="history-section" style={{ marginTop: '4rem', opacity: 0.9, transition: 'opacity 0.3s' }}>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '1rem', color: 'var(--text-primary)' }}>
              Session History
            </h3>
            <div className="table-container">
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Question</th>
                    <th>Responses</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(0, showAllHistory ? history.length : 3).map(item => (
                    <tr key={item.id}>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)', verticalAlign: 'top' }}>
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </td>
                      <td style={{ minWidth: '150px', maxWidth: '300px', verticalAlign: 'top', wordWrap: 'break-word', whiteSpace: 'pre-wrap' }}>
                        {expandedQuestions.includes(item.id) || item.question.length <= 80
                          ? item.question
                          : `${item.question.slice(0, 80)}...`}

                        {item.question.length > 80 && (
                          <button
                            onClick={() => toggleQuestionExpanded(item.id)}
                            style={{
                              background: 'none',
                              border: 'none',
                              color: 'var(--accent-1)',
                              fontSize: '0.8rem',
                              cursor: 'pointer',
                              display: 'block',
                              marginTop: '0.5rem',
                              padding: 0
                            }}
                          >
                            {expandedQuestions.includes(item.id) ? 'Show Less' : 'Show More'}
                          </button>
                        )}
                      </td>
                      <td className="response-cell" style={{ verticalAlign: 'top', width: '100%' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${item.responses.length}, 1fr)`, gap: '1rem' }}>
                          {item.responses.map((resp, idx) => (
                            <div key={idx} style={{ background: 'var(--bg-primary)', padding: '0.8rem', borderRadius: '8px', border: '1px solid var(--glass-border)' }}>
                              <div style={{ marginBottom: '0.5rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                                <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '0.75rem', display: 'flex', alignItems: 'center' }}>
                                  {resp.name}
                                  {item.category && resp.hallucinationType && (
                                    <span style={{ fontSize: '0.65rem', background: 'rgba(234, 179, 8, 0.2)', color: '#facc15', padding: '0.1rem 0.4rem', borderRadius: '8px', marginLeft: '0.5rem' }}>
                                      {item.category}
                                    </span>
                                  )}
                                </div>
                                <select
                                  value={resp.hallucinationType || ""}
                                  onChange={(e) => setResponseFlag(item.id, idx, 'hallucinationType', e.target.value)}
                                  className={`hallucination-select ${resp.hallucinationType ? 'flagged' : ''}`}
                                  style={{ padding: '0.2rem 0.5rem', fontSize: '0.7rem' }}
                                >
                                  <option value="">No Hallucination</option>
                                  <option value="Fabricated Facts">Fabricated Facts</option>
                                  <option value="Overconfidence">Overconfidence</option>
                                  <option value="Contradictions">Contradictions</option>
                                  <option value="Unsupported Claims">Unsupported Claims</option>
                                </select>
                                {resp.hallucinationType && (
                                  <>
                                    <select
                                      value={resp.validationMethod || ""}
                                      onChange={(e) => setResponseFlag(item.id, idx, 'validationMethod', e.target.value)}
                                      className="hallucination-select"
                                      style={{
                                        padding: '0.2rem 0.5rem',
                                        fontSize: '0.7rem',
                                        marginLeft: '0.5rem',
                                        borderColor: resp.validationMethod ? 'var(--accent-1)' : '',
                                      }}
                                    >
                                      <option value="" disabled>Method...</option>
                                      <option value="Cross-model comparison">Cross-model comparison</option>
                                      <option value="Logical reasoning">Logical reasoning</option>
                                      <option value="External reference check">External check</option>
                                    </select>
                                    <select
                                      value={resp.hallucinationPercentage || ""}
                                      onChange={(e) => setResponseFlag(item.id, idx, 'hallucinationPercentage', e.target.value)}
                                      className="hallucination-select"
                                      style={{
                                        padding: resp.hallucinationPercentage ? '0.2rem 0.3rem' : '0.2rem 0.5rem',
                                        fontSize: '0.7rem',
                                        marginLeft: '0.5rem',
                                        borderColor: resp.hallucinationPercentage ? 'var(--accent-1)' : '',
                                        width: resp.hallucinationPercentage ? '42px' : 'auto',
                                        textAlign: resp.hallucinationPercentage ? 'center' : 'left'
                                      }}
                                    >
                                      <option value="" disabled>% Hallucinated</option>
                                      <option value="10%">10%</option>
                                      <option value="25%">25%</option>
                                      <option value="50%">50%</option>
                                      <option value="75%">75%</option>
                                      <option value="100%">100%</option>
                                    </select>
                                  </>
                                )}
                              </div>
                              <div style={{ maxHeight: '120px', overflowY: 'auto', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {typeof resp.raw === 'object' ? JSON.stringify(resp.raw) : (resp.raw || 'N/A')}
                              </div>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td style={{ verticalAlign: 'top' }}>
                        <button
                          onClick={() => deleteHistoryItem(item.id)}
                          className="delete-btn"
                          title="Delete this query"
                        >
                          <X size={18} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {history.length > 3 && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem', animation: 'fadeInUp 0.3s ease-out' }}>
                <button
                  className="improve-prompt-btn"
                  onClick={() => setShowAllHistory(!showAllHistory)}
                >
                  {showAllHistory ? 'Collapse History View' : `View Full History (${history.length} Queries)`}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Metrics Section */}
        {metrics.length > 0 && (
          <section className="metrics-section" style={{ marginTop: '4rem', opacity: 0.9 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                Model Consistency Dashboard
              </h3>
              {categories.length > 1 && (
                <select
                  value={dashboardCategory}
                  onChange={(e) => setDashboardCategory(e.target.value)}
                  className="hallucination-select"
                  style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}
                >
                  {categories.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="metrics-grid" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', background: 'var(--bg-secondary)', padding: '2rem', borderRadius: '12px', border: '1px solid var(--glass-border)' }}>
              {metrics.map((m, idx) => (
                <div key={idx} className="metric-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{m.name}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      Reliability: <strong style={{ color: m.reliability >= 80 ? '#4ade80' : m.reliability >= 50 ? '#facc15' : '#f87171' }}>{m.reliability}%</strong>
                      &nbsp;<span style={{ opacity: 0.6 }}>({m.total - m.flagged} / {m.total} Clean)</span>
                    </span>
                  </div>
                  <div className="bar-track" style={{ width: '100%', height: '8px', background: 'rgba(0,0,0,0.3)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div className="fill-bar" style={{
                      width: `${m.reliability}%`,
                      height: '100%',
                      background: m.reliability >= 80 ? 'linear-gradient(90deg, #22c55e, #4ade80)' : m.reliability >= 50 ? 'linear-gradient(90deg, #eab308, #facc15)' : 'linear-gradient(90deg, #ef4444, #f87171)',
                      transition: 'width 0.8s cubic-bezier(0.4, 0, 0.2, 1)'
                    }}></div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Informational Section */}
        <section className="info-section">
          <h2 className="info-title">Why TruthLens?</h2>
          <div className="info-grid">
            <div className="info-card">
              <Activity className="info-icon" size={32} />
              <h3>Compare Models</h3>
              <p>
                Query leading generative networks simultaneously. Side-by-side responses reveal structural differences and highlight where distinct models may share or diverge on controversial facts.
              </p>
            </div>
            <div className="info-card">
              <Shield className="info-icon" size={32} />
              <h3>Detect Hallucinations</h3>
              <p>
                A hallucination occurs when an AI confidently asserts false information as fact. Isolating anomalies becomes much easier when cross-referencing different architectures.
              </p>
            </div>
            <div className="info-card">
              <FileText className="info-icon" size={32} />
              <h3>Validate Responses</h3>
              <p>
                By preserving session data in raw JSON format, we give students and researchers the tools to objectively log and audit AI accuracy across historical edge cases.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <p>AI TruthLens • Built for educational and validation purposes. AI models may produce inaccurate data.</p>
      </footer>

      {/* Settings Modal */}
      {showSettings && (
        <div className="modal-overlay">
          <div className="modal-content">
            <button className="close-btn" onClick={() => setShowSettings(false)}>
              <X size={24} />
            </button>
            <h2 className="modal-title">API Configuration</h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
              Your Hugging Face token is stored locally in your browser.
            </p>
            <form className="settings-form" onSubmit={saveSettings}>
              <div className="form-group">
                <label>Hugging Face Token</label>
                <input
                  type="password"
                  className="form-input"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="hf_..."
                  required
                />
              </div>
              <button type="submit" className="save-btn">Save Configuration</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
