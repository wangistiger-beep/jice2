import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import CaseEditor from '../CaseEditor';

function getSupabaseRestBaseUrl() {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  if (!baseUrl) throw new Error('Missing VITE_SUPABASE_URL');
  return `${baseUrl.replace(/\/$/, '')}/rest/v1`;
}

function getSupabaseAnonKey() {
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!anonKey) throw new Error('Missing VITE_SUPABASE_ANON_KEY');
  return anonKey;
}

async function supabaseRestRequest(pathWithQuery, { method = 'GET', token, body, timeoutMs = 15000 } = {}) {
  const base = getSupabaseRestBaseUrl();
  const anonKey = getSupabaseAnonKey();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${token || anonKey}`
    };

    const init = {
      method,
      headers,
      signal: controller.signal
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Prefer'] = 'return=representation';
      init.body = JSON.stringify(body);
    }

    const res = await fetch(`${base}${pathWithQuery.startsWith('/') ? '' : '/'}${pathWithQuery}`, init);
    const text = await res.text();
    const data = text ? (() => {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    })() : null;

    if (!res.ok) {
      const message = (data && typeof data === 'object' && 'message' in data && data.message)
        ? data.message
        : `Request failed: ${res.status}`;
      const err = new Error(message);
      err.status = res.status;
      err.data = data;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

function normalizeCaseForUi(row) {
  if (!row || typeof row !== 'object') return row;
  return {
    ...row,
    caseType: row.caseType ?? row.case_type,
    productType: row.productType ?? row.product_type,
    profitAmount: row.profitAmount ?? row.profit_amount,
    lossAmount: row.lossAmount ?? row.loss_amount,
    marketPotentialScore: row.marketPotentialScore ?? row.market_potential_score,
    potentialScale: row.potentialScale ?? row.potential_scale,
    rebuildPotential: row.rebuildPotential ?? row.rebuild_potential,
    reviewNotes: row.reviewNotes ?? row.review_notes,
    createdAt: row.createdAt ?? row.created_at,
    updatedAt: row.updatedAt ?? row.updated_at,
    profile: row.profile ?? {},
    success: row.success ?? {},
    failure: row.failure ?? {},
    assessment: row.assessment ?? {},
    rebuild: row.rebuild ?? {},
    execution: row.execution ?? {},
    monetization: row.monetization ?? {}
  };
}

function CaseStatusBadge({ status }) {
  const statusConfig = {
    draft: { label: '草稿', color: 'bg-gray-100 border-gray-500' },
    pending: { label: '审核中', color: 'bg-yellow-100 border-yellow-500' },
    published: { label: '已发布', color: 'bg-green-100 border-green-500' },
    rejected: { label: '已拒绝', color: 'bg-red-100 border-red-500' },
  };
  
  const config = statusConfig[status] || statusConfig.draft;
  
  return (
    <span className={`tag ${config.color}`}>
      {config.label}
    </span>
  );
}

const formatDate = (dateStr) => {
  const date = dateStr ? new Date(dateStr) : new Date();
  return date.toLocaleDateString('zh-CN');
};

function CaseRow({ caseItem, onEdit, onDelete, onView }) {
  return (
    <div className="brutal-card bg-white p-4 mb-4">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 bg-[#ffeb3b] border-4 border-black flex items-center justify-center text-2xl flex-shrink-0">
            {caseItem.logo || '📋'}
          </div>
          <div className="flex-1">
            <h3 className="font-black font-mono text-lg mb-1">{caseItem.title}</h3>
            <p className="font-mono text-sm text-gray-600 mb-2">
              {caseItem.category}
            </p>
            <div className="flex flex-wrap gap-2 mb-2">
              <CaseStatusBadge status={caseItem.status} />
            </div>
            {caseItem.tags && caseItem.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {caseItem.tags.map(tag => (
                  <span key={tag} className="tag bg-gray-100 text-xs px-2 py-0.5">
                    {tag}
                  </span>
                ))}
              </div>
            )}
            <p className="font-mono text-xs text-gray-400 mt-2">
              提交于: {formatDate(caseItem.createdAt)}
            </p>
            {caseItem.status === 'rejected' && caseItem.reviewNotes && (
              <div className="mt-3 p-3 bg-red-50 border-2 border-red-300">
                <p className="font-mono text-sm text-red-700">
                  <span className="font-black">审核意见：</span>
                  {caseItem.reviewNotes}
                </p>
              </div>
            )}
          </div>
        </div>
        
        <div className="flex flex-col sm:flex-row gap-2">
          {caseItem.status !== 'published' && (
            <button
              onClick={() => onEdit(caseItem)}
              className="brutal-btn bg-[#ffeb3b] px-4 py-2 text-sm font-mono uppercase"
            >
              ✏️ 编辑
            </button>
          )}
          {caseItem.status === 'published' && (
            <button
              onClick={() => onView(caseItem)}
              className="brutal-btn px-4 py-2 text-sm font-mono uppercase"
              style={{ backgroundColor: '#3b82f6', color: '#ffffff' }}
            >
              👁️ 查看
            </button>
          )}
          {caseItem.status === 'rejected' && (
            <button
              onClick={() => onEdit(caseItem)}
              className="brutal-btn px-4 py-2 text-sm font-mono uppercase"
              style={{ backgroundColor: '#22c55e', color: '#ffffff' }}
            >
              🔄 重新提交
            </button>
          )}
          {caseItem.status !== 'published' && (
            <button
              onClick={() => onDelete(caseItem)}
              className="brutal-btn px-4 py-2 text-sm font-mono uppercase"
              style={{ backgroundColor: '#ef4444', color: '#ffffff' }}
            >
              🗑️ 删除
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MyCases() {
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingCase, setEditingCase] = useState(null);
  const [filter, setFilter] = useState('all');
  const { getToken, user } = useAuth();

  const fetchMyCases = useCallback(async () => {
    try {
      if (!user?.id) {
        setCases([]);
        return;
      }

      const token = getToken?.();
      const data = await supabaseRestRequest(
        `/cases?select=id,title,category,product_type,logo,tags,case_type,profit_amount,loss_amount,profile,success,failure,assessment,rebuild,execution,monetization,market_potential_score,potential_scale,rebuild_potential,disclaimer,status,review_notes,created_at,updated_at&created_by=eq.${user.id}&order=created_at.desc&limit=200`,
        { token }
      );

      const rows = (Array.isArray(data) ? data : []).map(normalizeCaseForUi);
      setCases(rows);
    } catch (error) {
      console.error('Failed to fetch cases:', error);
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, [getToken, user?.id]);

  useEffect(() => {
    fetchMyCases();
  }, [fetchMyCases]);

  const handleEdit = (caseItem) => {
    setEditingCase(normalizeCaseForUi(caseItem));
  };

  const handleDelete = async (caseItem) => {
    if (!confirm('确定要删除这个案例吗？此操作不可撤销。')) {
      return;
    }

    try {
      const token = getToken?.();
      await supabaseRestRequest(`/cases?id=eq.${caseItem.id}`, { method: 'DELETE', token });
      await fetchMyCases();
    } catch (error) {
      alert('删除失败: ' + error.message);
    }
  };

  const handleView = (caseItem) => {
    window.open(`/startup/${caseItem.id}`, '_blank');
  };

  const handleSave = () => {
    setEditingCase(null);
    fetchMyCases();
  };

  const handleCancel = () => {
    setEditingCase(null);
  };

  const filteredCases = filter === 'all' 
    ? cases 
    : cases.filter(c => c.status === filter);

  if (editingCase) {
    return (
      <div>
        <div className="mb-8">
          <h1 className="font-black font-mono text-3xl uppercase mb-2">编辑案例</h1>
          <p className="font-mono text-gray-600">修改你的案例内容</p>
        </div>
        <CaseEditor
          caseData={editingCase}
          onSave={handleSave}
          onCancel={handleCancel}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="text-6xl mb-4">⏳</div>
          <p className="font-mono text-lg">加载案例中...</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8">
        <h1 className="font-black font-mono text-3xl uppercase mb-2">我的案例</h1>
        <p className="font-mono text-gray-600">查看和管理你提交的所有案例</p>
      </div>

      <div className="brutal-card bg-white p-4 mb-6">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-black font-mono uppercase text-sm">筛选:</span>
          {['all', 'draft', 'pending', 'published', 'rejected'].map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`brutal-btn px-4 py-2 text-sm font-mono uppercase ${
                filter === f ? 'bg-[#ffeb3b]' : 'bg-gray-100'
              }`}
            >
              {f === 'all' ? '全部' :
               f === 'draft' ? '草稿' :
               f === 'pending' ? '审核中' :
               f === 'published' ? '已发布' : '已拒绝'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {filteredCases.length > 0 ? (
          filteredCases.map((c) => (
            <CaseRow
              key={c.id}
              caseItem={c}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onView={handleView}
            />
          ))
        ) : (
          <div className="brutal-card bg-white p-12 text-center">
            <div className="text-6xl mb-4">📭</div>
            <p className="font-mono text-lg text-gray-600 mb-6">
              {filter === 'all' ? '你还没有提交任何案例' :
               filter === 'pending' ? '暂无待审核案例' :
               filter === 'published' ? '暂无已发布案例' :
               filter === 'rejected' ? '暂无已拒绝案例' : '暂无草稿'}
            </p>
            {filter === 'all' && (
              <a
                href="/user/submit"
                className="brutal-btn bg-[#ffeb3b] px-6 py-3 text-sm font-mono uppercase"
              >
                ✏️ 提交第一个案例
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
