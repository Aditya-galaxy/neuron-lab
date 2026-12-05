import pandas as pd, numpy as np
n=pd.read_pickle('data/raw/node_data_v1.pkl'); e=pd.read_pickle('data/raw/edge_data_v1.pkl')
print(n.shape, e.shape); print(n.dtypes.to_string())
r=n.iloc[0]
for c in n.columns:
    v=r[c]; print(c, type(v).__name__, getattr(v,'shape',''), (v if np.isscalar(v) else ''))
print(n[['scan_session','scan_idx']].value_counts().head(20))
print(e.population.value_counts()); print(e[e.population=='Connected'].shape)
print(n.layer.value_counts(), n.brain_area.value_counts())
