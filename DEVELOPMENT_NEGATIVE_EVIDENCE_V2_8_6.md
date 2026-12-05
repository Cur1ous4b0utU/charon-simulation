# CHARON V2.8.6 Negative Development Evidence

V2.8.6 tested 30-worker coordinate-median federation with permanently
disjoint schedule/profile shards. The predeclared single-replica pilot used
training seed 261, paired V2.8.5 initialization seed 241, and frozen development
seed 271.

The frozen global actor improved over tuned static ACHERON by 0.006590 and over
its paired centralized initialization by 0.002083, but its causal-MPC delta was
-0.006209 and it captured only 53.9% of expected witness headroom. The pilot
therefore returned `FEDERATED_SAC_INFERIOR_STOP`.

Five of six schedule/profile cells were near or above causal MPC. The dominant
failure was `pareto_stress/persistent_blocks`, where the federated actor was
-0.008401 below static and -0.034924 below MPC, although it improved by
+0.010201 over its centralized initialization.

A post-pilot checkpoint audit on the already consumed seed found that round 10
was better than the selected round 20 on the pilot environment, but still
failed the predeclared MPC and worst-cell margins. No checkpoint was relabelled
or substituted after observing the gate.

The likely mechanism is structural: only 5/30 workers observe each fixed shard,
so coordinate-wise median can suppress gradients that are specific to one
schedule/profile cell. V2.8.6 remains preserved and seeds 262--270 are not run.
Validation seeds 61--80 and final seeds 41--60 remain untouched.
