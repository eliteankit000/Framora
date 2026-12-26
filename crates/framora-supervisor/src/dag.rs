use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, VecDeque};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobGraphNode {
    pub id: String,
    pub engine_id: String,
    pub engine_version: String,
    pub binary_sha256: String,
    pub dependency_ids: Vec<String>,
    pub input_fingerprint: String,
    pub requires_gpu: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FingerprintInput<'a> {
    pub tool_id: &'a str,
    pub tool_version: &'a str,
    pub binary_sha256: &'a str,
    pub node_schema_version: u32,
    pub input_hashes: &'a [String],
    pub seed: u64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub width: u32,
    pub height: u32,
    pub color_space: &'a str,
}

pub fn compute_node_fingerprint(input: &FingerprintInput<'_>) -> String {
    let bytes = serde_json::to_vec(input).unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Kahn's topological sort verifying all dependencies exist and graph is acyclic.
/// Mirrors `server/lib/edit-mode/edit-dag.ts` invariants.
pub fn validate_dag_acyclic(nodes: &[JobGraphNode]) -> Result<Vec<String>, String> {
    let mut by_id = BTreeMap::new();
    let mut in_degree = BTreeMap::new();
    let mut dependents: BTreeMap<String, Vec<String>> = BTreeMap::new();

    for n in nodes {
        by_id.insert(n.id.clone(), n);
        in_degree.insert(n.id.clone(), 0usize);
        dependents.entry(n.id.clone()).or_default();
    }

    for n in nodes {
        for dep in &n.dependency_ids {
            if !by_id.contains_key(dep) {
                return Err(format!(
                    "DAG_INVALID_DEPENDENCY: node '{}' references missing '{}'",
                    n.id, dep
                ));
            }
            *in_degree.entry(n.id.clone()).or_insert(0) += 1;
            dependents
                .entry(dep.clone())
                .or_default()
                .push(n.id.clone());
        }
    }

    let mut queue: VecDeque<String> = in_degree
        .iter()
        .filter(|(_, d)| **d == 0)
        .map(|(id, _)| id.clone())
        .collect();
    let mut order = Vec::with_capacity(nodes.len());

    while let Some(id) = queue.pop_front() {
        order.push(id.clone());
        if let Some(children) = dependents.get(&id) {
            for c in children {
                if let Some(deg) = in_degree.get_mut(c) {
                    *deg = deg.saturating_sub(1);
                    if *deg == 0 {
                        queue.push_back(c.clone());
                    }
                }
            }
        }
    }

    if order.len() != nodes.len() {
        return Err("DAG_CYCLE_DETECTED: job graph contains a cycle".to_string());
    }
    Ok(order)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_acyclic_and_rejects_cycles() {
        let mk = |id: &str, deps: Vec<&str>| JobGraphNode {
            id: id.into(),
            engine_id: "ffmpeg".into(),
            engine_version: "7.0".into(),
            binary_sha256: "abc".into(),
            dependency_ids: deps.into_iter().map(String::from).collect(),
            input_fingerprint: "fp".into(),
            requires_gpu: false,
        };
        let order =
            validate_dag_acyclic(&[mk("qa", vec!["encode"]), mk("encode", vec![])]).unwrap();
        assert_eq!(order, vec!["encode", "qa"]);
        assert!(validate_dag_acyclic(&[mk("a", vec!["b"]), mk("b", vec!["a"])]).is_err());
    }
}
